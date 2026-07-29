import { appendTurnToHistory, saveToHistory } from '../../managers/history_manager.js';
import { formatPageContextInstruction, getActiveTabContent } from './active_tab_content.js';
import { classifyProviderError } from '../../managers/session/error_classifier.js';

const IMAGE_EDIT_MODES = new Set([
    'upscale',
    'expand',
    'remove_text',
    'remove_bg',
    'remove_watermark',
]);

function appendSystemInstruction(request, instruction) {
    const existing = String(request.systemInstruction || '').trim();
    return [existing, instruction].filter(Boolean).join('\n\n');
}

function createErrorResult(error) {
    const message = error?.message || String(error);
    const { kind: errorKind, retryable } = classifyProviderError(message);
    return {
        status: 'error',
        text: message,
        errorKind,
        retryable,
    };
}

export class QuickAskHandler {
    constructor(sessionManager, imageHandler) {
        this.sessionManager = sessionManager;
        this.imageHandler = imageHandler;
        // Quick-ask runs are isolated by content tab. A new quick ask in
        // the same tab replaces the previous one, while other tabs and the
        // side-panel chat keep running independently.
        this.activeRuns = new Map();
    }

    createRun(request, sender) {
        const tabId = sender?.tab?.id ?? null;
        const requestId =
            typeof request?.requestId === 'string' && request.requestId.trim()
                ? request.requestId.trim()
                : `quickask_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const scopeKey = `quickask:${tabId ?? 'none'}:${requestId}`;

        if (Number.isInteger(tabId)) this.cancelForTab(tabId);

        const run = { tabId, requestId, scopeKey };
        if (Number.isInteger(tabId)) this.activeRuns.set(tabId, run);
        return run;
    }

    finishRun(run) {
        if (!run || !Number.isInteger(run.tabId)) return;
        if (this.activeRuns.get(run.tabId) === run) this.activeRuns.delete(run.tabId);
    }

    cancelForTab(tabId) {
        const run = this.activeRuns.get(tabId);
        if (!run) return false;
        this.sessionManager.cancelCurrentRequest(run.scopeKey);
        this.activeRuns.delete(tabId);
        return true;
    }

    isActiveTab(tabId) {
        return this.activeRuns.has(tabId);
    }

    _sendToTab(tabId, payload) {
        if (!tabId) return;
        chrome.tabs.sendMessage(tabId, payload).catch(() => {});
    }

    _createRequestRoute(request) {
        const route = {
            source: request.source || 'toolbar',
            tabId: request.tabId ?? null,
        };
        if (request.requestId) route.requestId = request.requestId;
        if (request.sessionId) route.sessionId = request.sessionId;
        return route;
    }

    _createStreamUpdateHandler(tabId, request = {}) {
        const route = this._createRequestRoute(request);
        return (partialText, partialThoughts) => {
            this._sendToTab(tabId, {
                action: 'GEMINI_STREAM_UPDATE',
                text: partialText,
                thoughts: partialThoughts,
                ...route,
            });
        };
    }

    _sendStreamDone(tabId, result, savedSession, request = {}) {
        const payload = {
            action: 'GEMINI_STREAM_DONE',
            result,
            ...this._createRequestRoute(request),
        };

        if (savedSession !== undefined) {
            payload.sessionId = savedSession ? savedSession.id : null;
        }

        this._sendToTab(tabId, payload);
    }

    async _saveSuccessfulResult(text, result, filesObj = null, sessionId = null) {
        if (result && result.status === 'success') {
            if (sessionId) {
                const existingSession = await appendTurnToHistory(
                    sessionId,
                    text,
                    result,
                    filesObj
                );
                if (existingSession) return existingSession;
            }
            return await saveToHistory(text, result, filesObj);
        }
        return null;
    }

    async handleQuickAsk(request, sender) {
        const run = this.createRun(request, sender);
        const tabId = run.tabId;
        const routedRequest = {
            ...request,
            source: request.source || 'toolbar',
            tabId,
            requestId: run.requestId,
            requestScopeKey: run.scopeKey,
        };

        try {
            const promptRequest = await this._withPageContext(routedRequest, tabId);

            if (!promptRequest.sessionId) {
                await this.sessionManager.resetContext();
            } else {
                await this.sessionManager.ensureInitialized();
            }

            const onUpdate = this._createStreamUpdateHandler(tabId, routedRequest);
            const result = await this.sessionManager.handleSendPrompt(promptRequest, onUpdate);
            const savedSession = await this._saveSuccessfulResult(
                routedRequest.text,
                result,
                null,
                promptRequest.sessionId || null
            );
            this._sendStreamDone(tabId, result, savedSession, routedRequest);
        } catch (error) {
            console.error('[Gemini Nexus] Quick ask failed:', error);
            this._sendStreamDone(tabId, createErrorResult(error), undefined, routedRequest);
        } finally {
            this.finishRun(run);
        }
    }

    async handleQuickAskImage(request, sender) {
        const run = this.createRun(request, sender);
        const tabId = run.tabId;
        const routedRequest = {
            ...request,
            source: request.source || 'toolbar',
            tabId,
            requestId: run.requestId,
            requestScopeKey: run.scopeKey,
        };

        try {
            const imgRes = await this.imageHandler.fetchImage(request.url);

            if (imgRes.error) {
                const imageErrorMessage = 'Failed to load image: ' + imgRes.error;
                const { kind: errorKind, retryable } = classifyProviderError(imageErrorMessage);
                this._sendStreamDone(
                    tabId,
                    {
                        status: 'error',
                        text: imageErrorMessage,
                        errorKind,
                        retryable,
                    },
                    undefined,
                    routedRequest
                );
                return;
            }

            const promptRequest = {
                ...routedRequest,
                text: routedRequest.text,
                model: routedRequest.model,
                sessionId: routedRequest.sessionId || null,
                files: [
                    {
                        base64: imgRes.base64,
                        type: imgRes.type,
                        name: imgRes.name,
                    },
                ],
            };

            if (!promptRequest.sessionId) {
                await this.sessionManager.resetContext();
            } else {
                await this.sessionManager.ensureInitialized();
            }

            const onUpdate = this._createStreamUpdateHandler(tabId, routedRequest);
            const result = await this.sessionManager.handleSendPrompt(promptRequest, onUpdate);
            const normalizedResult = this._normalizeImageQuickAskResult(routedRequest, result);
            const savedSession = await this._saveSuccessfulResult(
                request.text,
                normalizedResult,
                [{ base64: imgRes.base64 }],
                promptRequest.sessionId || null
            );
            this._sendStreamDone(tabId, normalizedResult, savedSession, routedRequest);
        } catch (error) {
            console.error('[Gemini Nexus] Image quick ask failed:', error);
            this._sendStreamDone(tabId, createErrorResult(error), undefined, routedRequest);
        } finally {
            this.finishRun(run);
        }
    }

    async _withPageContext(request, tabId) {
        if (request.includePageContext !== true) return request;

        const pageContent = await getActiveTabContent(tabId);
        if (!pageContent) return request;

        return {
            ...request,
            systemInstruction: appendSystemInstruction(
                request,
                formatPageContextInstruction(pageContent)
            ),
        };
    }

    _normalizeImageQuickAskResult(request, result) {
        if (!result) return result;

        if (!IMAGE_EDIT_MODES.has(request.imageMode)) {
            if (!Array.isArray(result.images) || result.images.length === 0) return result;
            return {
                ...result,
                images: [],
            };
        }

        if (!Array.isArray(result.images) || result.images.length <= 1) return result;

        return {
            ...result,
            images: result.images.slice(0, 1),
        };
    }
}
