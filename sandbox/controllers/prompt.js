import { appendMessage } from '../render/message.js';
import { sendToBackground, saveSessionsToStorage } from '../../shared/messaging/index.js';
import { t } from '../core/i18n.js';
import {
    getImageAttachmentDataUrls,
    normalizeMessageImages,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import {
    appendAttachmentTextBlocks,
    prepareAttachmentsForRequest,
} from '../../shared/attachments/capabilities.js';
import { createPrefixedId } from '../../shared/utils/index.js';
import { getLiveArtifactsSystemInstruction } from '../core/live_artifacts.js';

// Idle (no stream / tool activity) budget before the UI treats a run as stuck.
// Browser-control tool loops may legitimately run longer between model turns.
const WATCHDOG_DEFAULT_MS = 90 * 1000;
const WATCHDOG_BROWSER_CONTROL_MS = 3 * 60 * 1000;
// If the stop button is stuck with no stream activity, a second click may
// force-clear and send instead of only cancelling forever.
// Measured from last activity only — NOT from generation start (a healthy
// multi-minute browser-control run still produces regular tool/stream events).
const STUCK_GENERATION_MS = 12 * 1000;

export class PromptController {
    constructor(sessionManager, uiController, imageManager, appController) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.imageManager = imageManager;
        this.app = appController;
        this.cancellationTimestamp = 0;
        this.generationStartedAt = 0;
        this.lastGenerationActivityAt = 0;
    }

    buildRequestPayload(text, files, sessionId, extra = {}) {
        const selectedProvider = this.app.getSelectedProvider();
        const selectedModel = this.app.getSelectedModel();
        const conn = this.getConnectionData();
        const activePreset = this.app.getActiveSystemPromptPreset?.() || null;
        const presetInstruction = activePreset?.content || '';
        const liveArtifactsInstruction =
            this.app.liveArtifactsEnabled === true
                ? getLiveArtifactsSystemInstruction(this.getUiLanguage())
                : '';
        const extraSystemInstruction =
            typeof extra.systemInstruction === 'string' ? extra.systemInstruction.trim() : '';
        const systemInstructionParts = [
            presetInstruction
                ? {
                      kind: 'preset',
                      label: activePreset?.name || t('systemPromptPresets'),
                      text: presetInstruction,
                  }
                : null,
            liveArtifactsInstruction
                ? {
                      kind: 'live-artifacts',
                      label: t('liveArtifacts'),
                      text: liveArtifactsInstruction,
                  }
                : null,
            extraSystemInstruction
                ? {
                      kind: 'extra',
                      label: t('requestPreviewAdditionalSystem'),
                      text: extraSystemInstruction,
                  }
                : null,
        ].filter(Boolean);
        const systemInstruction = systemInstructionParts
            .map((part) => part.text)
            .filter(Boolean)
            .join('\n\n');
        const requestExtra = { ...extra };
        delete requestExtra.systemInstruction;

        // Multi-server MCP: collect all enabled servers
        let mcpServers = [];
        if (conn && Array.isArray(conn.mcpServers) && conn.mcpServers.length > 0) {
            mcpServers = conn.mcpServers.filter(
                (serverConfig) =>
                    serverConfig &&
                    serverConfig.enabled !== false &&
                    serverConfig.url &&
                    serverConfig.url.trim()
            );
        } else if (conn && (conn.mcpServerUrl || conn.mcpTransport)) {
            // Legacy single-server fallback
            mcpServers = [
                {
                    id: '_legacy_',
                    name: '',
                    transport: conn.mcpTransport || 'sse',
                    url: conn.mcpServerUrl || '',
                    enabled: true,
                    toolMode: 'all',
                    enabledTools: [],
                },
            ];
        }

        const enableMcpTools = conn.mcpEnabled === true && mcpServers.length > 0;
        const firstServer = mcpServers[0] || null;

        return {
            action: 'SEND_PROMPT',
            text,
            files,
            provider: selectedProvider,
            model: selectedModel,
            uiLanguage: this.getUiLanguage(),
            webThinkingLevel: conn.webThinkingLevel,
            includePageContext: this.app.pageContextActive,
            pageContextSelection: this.app.getPageContextSelection?.() || null,
            contextMode: this.app.contextSettings?.mode || 'summary',
            contextRecentTurns: this.app.contextSettings?.recentTurns || 10,
            enableBrowserControl: this.app.browserControlActive,
            liveArtifactsEnabled: this.app.liveArtifactsEnabled === true,
            hostIsTab: this.app.hostIsTab === true,
            enableMcpTools,
            mcpServers,
            mcpTransport: firstServer ? firstServer.transport || 'sse' : 'sse',
            mcpServerUrl: firstServer ? firstServer.url || '' : '',
            mcpServerId: firstServer ? firstServer.id : null,
            mcpToolMode: firstServer && firstServer.toolMode ? firstServer.toolMode : 'all',
            mcpEnabledTools:
                firstServer && Array.isArray(firstServer.enabledTools)
                    ? firstServer.enabledTools
                    : [],
            sessionId,
            ...(systemInstruction ? { systemInstruction, systemInstructionParts } : {}),
            ...requestExtra,
        };
    }

    getUiLanguage() {
        const lang = document.documentElement.lang || '';
        return lang.toLowerCase().startsWith('en') ? 'en' : 'zh';
    }

    getConnectionData() {
        return this.ui && this.ui.settings && this.ui.settings.connectionData
            ? this.ui.settings.connectionData
            : {};
    }

    getConnectionProvider() {
        return this.app.getSelectedProvider?.() || 'web';
    }

    canEditHistory() {
        return this.getConnectionProvider() !== 'web';
    }

    getMessageEditOptions(messageIndex) {
        if (!this.canEditHistory()) return {};

        return {
            onEdit: (nextText) => this.resendFromMessage(messageIndex, nextText),
        };
    }

    setGeneratingState(isGenerating, sessionId = null, requestId = null) {
        this.app.isGenerating = isGenerating;
        this.app.generatingSessionId = isGenerating ? sessionId : null;
        this.app.generatingRequestId = isGenerating ? requestId : null;
        this.app.generatingTabId = isGenerating ? this.app.currentTabId || null : null;
        if (isGenerating) {
            const now = Date.now();
            this.generationStartedAt = now;
            this.lastGenerationActivityAt = now;
        } else {
            this.generationStartedAt = 0;
            this.lastGenerationActivityAt = 0;
        }
        this.ui.setLoading(isGenerating);
        this.app.sessionFlow.refreshHistoryUI();
        this._armGenerationWatchdog(isGenerating);
    }

    /** Call on stream/tool activity so stuck detection does not fire mid-loop. */
    markGenerationActivity() {
        if (!this.app.isGenerating) return;
        this.lastGenerationActivityAt = Date.now();
        // Re-arm idle watchdog: absolute wall-clock timers incorrectly kill
        // healthy browser-control loops that stay active for many minutes.
        this._armGenerationWatchdog(true);
    }

    /**
     * True when the UI thinks a run is active but it has been silent long
     * enough that SW death / dropped GEMINI_REPLY is likely. Used so a
     * subsequent send click can force-clear and send instead of only cancel.
     */
    isGenerationLikelyStuck() {
        if (!this.app.isGenerating) return false;
        const now = Date.now();
        const last = this.lastGenerationActivityAt || this.generationStartedAt || now;
        return now - last >= STUCK_GENERATION_MS;
    }

    /**
     * Hard-reset generating UI/state. Safe to call multiple times.
     * Does not send CANCEL_PROMPT (caller may do that).
     */
    forceClearGenerating({ status = '', keepStatusMs = 2500 } = {}) {
        if (this._generationWatchdogTimer) {
            clearTimeout(this._generationWatchdogTimer);
            this._generationWatchdogTimer = null;
        }
        this.app.isGenerating = false;
        this.app.generatingSessionId = null;
        this.app.generatingRequestId = null;
        this.app.generatingTabId = null;
        this.generationStartedAt = 0;
        this.lastGenerationActivityAt = 0;
        this.ui.setLoading(false);
        this.app.messageHandler?.clearActiveStream?.();
        this.app.sessionFlow?.refreshHistoryUI?.();
        if (status) {
            this.ui.updateStatus(status);
            if (this._forceClearStatusTimer) clearTimeout(this._forceClearStatusTimer);
            this._forceClearStatusTimer = setTimeout(() => {
                this._forceClearStatusTimer = null;
                if (!this.app.isGenerating) this.ui.updateStatus('');
            }, keepStatusMs);
        }
    }

    /**
     * If stream/reply never reaches the sandbox (parent postMessage drop,
     * SW death, network hang), isGenerating stays true and the send button
     * becomes a silent Stop/Cancel with no further progress. Auto-recover.
     * Budget is idle time since last activity (stream/tool), not wall clock
     * from send — re-armed by markGenerationActivity().
     */
    getCancellationPayload() {
        return {
            action: 'CANCEL_PROMPT',
            sidePanelTabId: this.app.generatingTabId || this.app.currentTabId || null,
            sessionId: this.app.generatingSessionId || null,
            requestId: this.app.generatingRequestId || null,
        };
    }

    _armGenerationWatchdog(isGenerating) {
        if (this._generationWatchdogTimer) {
            clearTimeout(this._generationWatchdogTimer);
            this._generationWatchdogTimer = null;
        }
        if (!isGenerating) return;
        const startedFor = this.app.generatingSessionId;
        const startedRequestId = this.app.generatingRequestId;
        const timeoutMs =
            this.app.browserControlActive === true
                ? WATCHDOG_BROWSER_CONTROL_MS
                : WATCHDOG_DEFAULT_MS;
        this._generationWatchdogTimer = setTimeout(() => {
            this._generationWatchdogTimer = null;
            if (!this.app.isGenerating) return;
            if (startedFor && this.app.generatingSessionId !== startedFor) return;
            if (startedRequestId && this.app.generatingRequestId !== startedRequestId) return;

            const last = this.lastGenerationActivityAt || this.generationStartedAt || 0;
            const idleMs = last ? Date.now() - last : timeoutMs;
            // Activity arrived after we scheduled this timer (race); re-arm.
            if (idleMs < timeoutMs) {
                this._armGenerationWatchdog(true);
                return;
            }

            console.warn(
                `[Gemini Nexus] Generation watchdog: clearing stuck isGenerating after ${timeoutMs}ms idle`
            );
            // Cancel the SW run so late tool outputs / replies cannot race a
            // new send. forceClear alone only unlocks UI and drops messages.
            this.cancellationTimestamp = Date.now();
            sendToBackground(this.getCancellationPayload());
            this.forceClearGenerating({ status: t('requestTimedOut'), keepStatusMs: 4000 });
        }, timeoutMs);
    }

    getMessageFiles(message) {
        const attachments = normalizeUserAttachments(message?.attachments);
        if (attachments.length > 0) return attachments;
        return this.buildFilesFromImages(normalizeMessageImages(message?.image));
    }

    buildFilesFromImages(images) {
        return images.map((base64, index) => {
            const mimeMatch = typeof base64 === 'string' ? base64.match(/^data:([^;]+);/) : null;
            const type = mimeMatch ? mimeMatch[1] : 'image/png';
            const ext = type.split('/')[1] || 'png';
            return {
                base64,
                type,
                name: `edited-message-${index + 1}.${ext}`,
            };
        });
    }

    formatAttachmentFeedback(feedback) {
        const parts = [];
        const format = (key, replacements = {}) => {
            let message = t(key);
            Object.entries(replacements).forEach(([name, value]) => {
                message = message.replace(`{${name}}`, String(value));
            });
            return message;
        };

        if (feedback.injectedTextFiles.length > 0) {
            parts.push(
                format('attachmentTextFilesInjected', {
                    count: feedback.injectedTextFiles.length,
                })
            );
        }
        if (feedback.ignoredImages.length > 0) {
            parts.push(format('attachmentImagesIgnored', { count: feedback.ignoredImages.length }));
        }
        if (feedback.skippedPdfs.length > 0) {
            parts.push(format('attachmentPdfsSkipped', { count: feedback.skippedPdfs.length }));
        }
        if (feedback.skippedTooLarge.length > 0) {
            parts.push(
                format('attachmentOversizeSkipped', {
                    count: feedback.skippedTooLarge.length,
                    perFile: feedback.maxCharsPerFile.toLocaleString(),
                    total: feedback.maxTotalChars.toLocaleString(),
                })
            );
        }
        if (feedback.skippedUnsupported.length > 0) {
            parts.push(
                format('attachmentUnsupportedSkipped', {
                    count: feedback.skippedUnsupported.length,
                })
            );
        }
        if (feedback.readFailures.length > 0) {
            parts.push(format('attachmentReadFailed', { count: feedback.readFailures.length }));
        }

        return parts.join(' ');
    }

    getAttachmentFeedbackKind(feedback) {
        return feedback.ignoredImages.length > 0 ||
            feedback.skippedPdfs.length > 0 ||
            feedback.skippedTooLarge.length > 0 ||
            feedback.skippedUnsupported.length > 0 ||
            feedback.readFailures.length > 0
            ? 'warning'
            : 'info';
    }

    async prepareOutgoingAttachments(text, files) {
        const provider = this.app.getSelectedProvider();
        const model = this.app.getSelectedModel();
        const prepared = await prepareAttachmentsForRequest(files, provider, model);
        return {
            ...prepared,
            requestText: appendAttachmentTextBlocks(text, prepared.textBlocks),
            feedbackMessage: this.formatAttachmentFeedback(prepared.feedback),
        };
    }

    getEffectiveOutgoingText(text, files) {
        const normalizedText = String(text || '').trim();
        const normalizedFiles = normalizeUserAttachments(files);
        const canRunPresetOnPage =
            !normalizedText &&
            normalizedFiles.length === 0 &&
            this.app.pageContextActive === true &&
            Boolean(this.app.getActiveSystemPromptPreset?.());
        return normalizedText || (canRunPresetOnPage ? t('presetPageContextPrompt') : '');
    }

    buildPreviewFingerprint(text, files, session = this.sessionManager.getCurrentSession()) {
        const normalizedFiles = normalizeUserAttachments(files).map((file) => ({
            name: file.name || '',
            type: file.type || '',
            delivery: file.delivery || '',
            dataLength: typeof file.base64 === 'string' ? file.base64.length : 0,
            textLength: typeof file.textContent === 'string' ? file.textContent.length : 0,
        }));
        const historyShape = (Array.isArray(session?.messages) ? session.messages : []).map(
            (message) => ({
                role: message?.role || '',
                kind: message?.kind || '',
                text: String(message?.text || ''),
                attachments: normalizeUserAttachments(message?.attachments).map((file) => ({
                    name: file.name || '',
                    type: file.type || '',
                    delivery: file.delivery || '',
                    dataLength: typeof file.base64 === 'string' ? file.base64.length : 0,
                    textLength: typeof file.textContent === 'string' ? file.textContent.length : 0,
                })),
            })
        );
        return JSON.stringify({
            text: String(text || ''),
            files: normalizedFiles,
            provider: this.app.getSelectedProvider(),
            model: this.app.getSelectedModel(),
            pageContextActive: this.app.pageContextActive === true,
            pageContextSelection: this.app.getPageContextSelection?.() || null,
            contextSettings: this.app.contextSettings || null,
            browserControl: this.app.browserControlActive === true,
            liveArtifacts: this.app.liveArtifactsEnabled === true,
            presetId: this.app.getActiveSystemPromptPresetId?.() || null,
            presetText: this.app.getActiveSystemPromptText?.() || '',
            sessionId: session?.id || null,
            history: historyShape,
        });
    }

    async createPromptPreviewRequest() {
        if (this.app.isSelectedRouteAvailable?.() === false) {
            throw new Error(t('providerRouteUnavailable'));
        }

        const inputText = this.ui.inputFn.value.trim();
        const normalizedFiles = normalizeUserAttachments(this.imageManager.getFiles());
        const effectiveText = this.getEffectiveOutgoingText(inputText, normalizedFiles);
        const prepared = await this.prepareOutgoingAttachments(effectiveText, normalizedFiles);
        if (!prepared.requestText && prepared.requestFiles.length === 0) {
            throw new Error(t('requestPreviewNothingToPreview'));
        }

        const session = this.sessionManager.getCurrentSession();
        const requestId = createPrefixedId('preview');
        const payload = this.buildRequestPayload(
            prepared.requestText,
            prepared.requestFiles,
            session?.id || null,
            {
                action: 'PREVIEW_PROMPT',
                requestId,
                originalUserText: effectiveText,
                historyPromptText: effectiveText,
                historyFiles: prepared.historyAttachments,
                historyOverride: Array.isArray(session?.messages) ? session.messages : [],
                attachmentCapabilities: prepared.capabilities,
            }
        );

        return {
            payload,
            requestId,
            fingerprint: this.buildPreviewFingerprint(effectiveText, normalizedFiles, session),
            feedbackMessage: [
                prepared.feedbackMessage,
                this.app.getPageContextLongWarning?.() || '',
            ]
                .filter(Boolean)
                .join(' '),
        };
    }

    getCurrentPreviewFingerprint() {
        const files = normalizeUserAttachments(this.imageManager.getFiles());
        const text = this.getEffectiveOutgoingText(this.ui.inputFn.value, files);
        return this.buildPreviewFingerprint(text, files, this.sessionManager.getCurrentSession());
    }

    async sendPromptText(text, files = [], options = {}) {
        if (this.app.isGenerating) {
            console.info('[Gemini Nexus] send ignored: already generating', {
                sessionId: this.app.generatingSessionId,
            });
            return;
        }

        if (this.app.isSelectedRouteAvailable?.() === false) {
            this.ui.updateStatus(t('providerRouteUnavailable'));
            return;
        }

        const normalizedFiles = normalizeUserAttachments(files);
        const effectiveText = this.getEffectiveOutgoingText(text, normalizedFiles);
        const prepared = await this.prepareOutgoingAttachments(effectiveText, normalizedFiles);
        const pageContextWarning = this.app.getPageContextLongWarning?.() || '';
        const combinedFeedbackMessage = [prepared.feedbackMessage, pageContextWarning]
            .filter(Boolean)
            .join(' ');
        const requestText = prepared.requestText;
        const requestFiles = prepared.requestFiles;
        const historyAttachments = prepared.historyAttachments;

        if (!requestText && requestFiles.length === 0) {
            if (combinedFeedbackMessage) {
                this.ui.showAttachmentFeedback?.(combinedFeedbackMessage, {
                    kind: 'warning',
                    durationMs: 0,
                });
            }
            this.ui.updateStatus(t('enterMessageToSend'));
            setTimeout(() => {
                if (!this.app.isGenerating) this.ui.updateStatus('');
            }, 2000);
            return;
        }

        if (!this.sessionManager.currentSessionId) {
            const newSession = this.sessionManager.createSession(this.app.getCurrentChatRoute?.());
            this.app.applyDraftSystemPromptPresetToSession?.(newSession);
            this.app.applyDraftChatRouteToSession?.(newSession);
        }

        const currentId = this.sessionManager.currentSessionId;
        const session = this.sessionManager.getCurrentSession();
        if (!session) {
            console.error('[Gemini Nexus] send aborted: no current session after create');
            this.ui.updateStatus(t('sessionCreateFailed'));
            return;
        }
        session.route = {
            provider: this.app.getSelectedProvider(),
            model: this.app.getSelectedModel(),
        };

        if (session.messages.length === 0) {
            const titleUpdate = this.sessionManager.updateTitle(
                currentId,
                effectiveText || historyAttachments[0]?.name || t('imageSent')
            );
            if (titleUpdate) this.app.sessionFlow.refreshHistoryUI();
        }

        const displayAttachments = historyAttachments.length > 0 ? historyAttachments : null;
        const messageIndex = session.messages.length;

        appendMessage(this.ui.historyDiv, effectiveText, 'user', displayAttachments, null, null, {
            ...this.getMessageEditOptions(messageIndex),
            sessionMessageIndex: messageIndex,
        });

        this.sessionManager.addMessage(currentId, 'user', effectiveText, displayAttachments);

        saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
            type: 'upsertSession',
            sessionId: currentId,
        });

        // Stay on the current session without a full switchToSession remount.
        // switchToSession re-renders the whole history and, when session.context
        // is null (normal for Web + API providers), fires RESET_CONTEXT which
        // clears AuthManager tokens and rotates multi-account pointers — that
        // must not run on every send.
        this.app.boundSessionId = currentId;
        this.app.saveCurrentTabSessionBinding?.(currentId);
        this.app.sessionFlow.refreshHistoryUI();

        if (session.context) {
            sendToBackground({
                action: 'SET_CONTEXT',
                context: session.context,
                provider: this.app.getSelectedProvider(),
                model: this.app.getSelectedModel(),
            });
        }

        this.ui.resetInput();
        this.imageManager.clearFile();
        if (combinedFeedbackMessage) {
            this.ui.showAttachmentFeedback?.(combinedFeedbackMessage, {
                kind:
                    pageContextWarning ||
                    this.getAttachmentFeedbackKind(prepared.feedback) === 'warning'
                        ? 'warning'
                        : 'info',
                durationMs: 0,
            });
        } else {
            this.ui.clearAttachmentFeedback?.();
        }

        const requestId = createPrefixedId('prompt');
        this.setGeneratingState(true, currentId, requestId);

        const payload = this.buildRequestPayload(requestText, requestFiles, currentId, {
            requestId,
            historyPromptText: effectiveText,
            historyFiles: historyAttachments,
            attachmentCapabilities: prepared.capabilities,
            ...(options.preparedPromptSnapshot
                ? { preparedPromptSnapshot: options.preparedPromptSnapshot }
                : {}),
        });
        console.info('[Gemini Nexus] SEND_PROMPT → parent', {
            sessionId: currentId,
            provider: payload.provider,
            model: payload.model,
            enableBrowserControl: payload.enableBrowserControl,
            textLen: requestText.length,
            files: requestFiles.length,
            attachmentCapabilities: prepared.capabilities,
        });
        sendToBackground(payload);
    }

    async send() {
        if (this.app.isGenerating) return;

        const text = this.ui.inputFn.value.trim();
        const files = this.imageManager.getFiles();

        await this.sendPromptText(text, files);
    }

    async sendFromPreview({ preparedPromptSnapshot = null } = {}) {
        if (!preparedPromptSnapshot) {
            this.ui.updateStatus(t('requestPreviewFailed'));
            return;
        }
        const text = this.ui.inputFn.value.trim();
        const files = this.imageManager.getFiles();
        await this.sendPromptText(text, files, { preparedPromptSnapshot });
    }

    async sendText(text) {
        const nextText = String(text || '').trim();
        await this.sendPromptText(nextText, []);
    }

    async resendFromMessage(messageIndex, editedText) {
        if (this.app.isGenerating) return false;
        if (!this.canEditHistory()) {
            this.ui.updateStatus(t('editNotSupportedForWeb'));
            setTimeout(() => {
                if (!this.app.isGenerating) this.ui.updateStatus('');
            }, 3000);
            return false;
        }

        const currentId = this.sessionManager.currentSessionId;
        const session = this.sessionManager.getCurrentSession();
        if (!session || !Array.isArray(session.messages)) return false;

        const target = session.messages[messageIndex];
        const files = this.getMessageFiles(target);
        const nextText = (editedText || '').trim();
        if (!target || target.role !== 'user' || (!nextText && files.length === 0)) {
            return false;
        }

        const prepared = await this.prepareOutgoingAttachments(nextText, files);
        if (!prepared.requestText && prepared.requestFiles.length === 0) {
            if (prepared.feedbackMessage) {
                this.ui.showAttachmentFeedback?.(prepared.feedbackMessage, {
                    kind: 'warning',
                    durationMs: 0,
                });
            }
            return false;
        }

        const editResult = this.sessionManager.editUserMessageAndTruncate(
            currentId,
            messageIndex,
            nextText
        );
        if (!editResult) return false;

        const editedAttachments = prepared.historyAttachments;
        if (editedAttachments.length > 0) {
            editResult.message.attachments = editedAttachments;
            const images = getImageAttachmentDataUrls(editedAttachments);
            if (images.length > 0) editResult.message.image = images;
            else delete editResult.message.image;
        } else {
            delete editResult.message.attachments;
            delete editResult.message.image;
        }

        saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
            type: 'replaceSession',
            sessionId: currentId,
        });
        this.app.sessionFlow.refreshHistoryUI();
        this.app.rerender();

        this.imageManager.clearFile();
        this.ui.resetInput();
        if (prepared.feedbackMessage) {
            this.ui.showAttachmentFeedback?.(prepared.feedbackMessage, {
                kind: this.getAttachmentFeedbackKind(prepared.feedback),
                durationMs: 0,
            });
        } else {
            this.ui.clearAttachmentFeedback?.();
        }
        const requestId = createPrefixedId('prompt');
        this.setGeneratingState(true, currentId, requestId);

        sendToBackground(
            this.buildRequestPayload(prepared.requestText, prepared.requestFiles, currentId, {
                requestId,
                historyPromptText: nextText,
                historyFiles: prepared.historyAttachments,
                historyOverride: editResult.previousMessages,
                sessionSnapshot: editResult.session,
                attachmentCapabilities: prepared.capabilities,
            })
        );

        return true;
    }

    cancel() {
        // Always clear local generating UI even if state was half-desynced
        // (isGenerating true without a live SW run). Previously we returned
        // early when !isGenerating, leaving a stuck Stop button with no way out.
        const wasGenerating = this.app.isGenerating === true;
        this.cancellationTimestamp = Date.now();
        if (wasGenerating) {
            sendToBackground(this.getCancellationPayload());
        }
        this.forceClearGenerating({
            status: wasGenerating ? t('cancelled') : '',
            keepStatusMs: 2500,
        });
    }

    isCancellationRecent() {
        return Date.now() - this.cancellationTimestamp < 2000; // 2s window
    }
}
