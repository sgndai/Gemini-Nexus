import {
    appendAiMessage,
    appendAiMessageIfDisplayable,
    invalidateSessionContextSummary,
    replaceSessionSnapshot,
} from '../../managers/history_manager.js';
import { PromptBuilder } from './prompt/builder.js';
import { applyPreparedPromptSnapshot } from './prompt/prepared_preview.js';
import { ToolExecutor } from './prompt/tool_executor.js';
import {
    buildNarrationNudgePrompt,
    buildToolContinuationPrompt,
    createNarrationIntermediateAiResult,
    detectPromptLanguage,
    executePendingToolResult,
    getToolResultsFiles,
    injectBrowserControlSnapshot,
    looksLikeUnexecutedBrowserActionPlan,
    persistToolOutputMessages,
    updateBrowserControlFunctionResponses,
} from './prompt/tool_loop.js';
import { toControlTabSummary } from '../../control/tabs.js';
import { classifyProviderError } from '../../managers/session/error_classifier.js';

export { hasInlinePageSnapshot } from './prompt/tool_loop.js';

// One free retry when the model narrates a browser step without tool JSON.
const MAX_NARRATION_NUDGES = 1;

// Spaces out looped requests to avoid rate-limit bursts.
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const REQUEST_CANCELLED_TEXT = 'Request cancelled.';

async function getStoredProvider() {
    try {
        const stored = await chrome.storage.local.get(['geminiProvider', 'geminiUseOfficialApi']);
        return stored.geminiProvider || (stored.geminiUseOfficialApi === true ? 'official' : 'web');
    } catch (error) {
        console.warn('Failed to read provider from chrome.storage:', error);
        return 'web';
    }
}

async function sendRuntimeMessage(message) {
    try {
        await chrome.runtime.sendMessage(message);
    } catch {
        // 静默忽略:消息发送失败时接收方可能已销毁,无法记录
    }
}

function getBrowserControlTaskTitle(text) {
    const normalized = String(text || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!normalized) return 'Browser control';
    return normalized.length > 28 ? `${normalized.slice(0, 27)}...` : normalized;
}

export class PromptHandler {
    constructor(sessionManager, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.controlManager = controlManager;
        this.builder = new PromptBuilder(controlManager, mcpManager);
        this.toolExecutor = new ToolExecutor(controlManager, mcpManager);
        this.activeRuns = new Map();
    }

    createRunLaneKey(request) {
        const tabId = Number.isInteger(request?.sidePanelTabId)
            ? request.sidePanelTabId
            : 'standalone';
        return `sidepanel:${tabId}`;
    }

    createRunScopeKey(request, requestId) {
        return `${this.createRunLaneKey(request)}:${requestId}`;
    }

    cancel(criteria = {}, { notify = false } = {}) {
        const tabId = Number.isInteger(criteria?.sidePanelTabId)
            ? criteria.sidePanelTabId
            : Number.isInteger(criteria?.tabId)
              ? criteria.tabId
              : null;
        const sessionId = criteria?.sessionId || null;
        const requestId = criteria?.requestId || null;
        let cancelled = false;

        for (const run of this.activeRuns.values()) {
            if (tabId !== null && run.request?.sidePanelTabId !== tabId) continue;
            if (sessionId && run.request?.sessionId !== sessionId) continue;
            if (requestId && run.id !== requestId) continue;
            cancelled = this.cancelRun(run, { notify }) || cancelled;
        }
        return cancelled;
    }

    cancelRun(run, { notify = false } = {}) {
        if (!run || run.cancelled) return false;
        run.cancelled = true;
        this.sessionManager?.cancelCurrentRequest?.(run.scopeKey);
        if (notify) sendRuntimeMessage(this.createCancellationReply(run));
        return true;
    }

    cancelSidePanelTab(tabId, options = {}) {
        if (!Number.isInteger(tabId)) return false;
        return this.cancel({ sidePanelTabId: tabId }, options);
    }

    cancelBrowserControlRuns() {
        let cancelled = false;
        for (const run of this.activeRuns.values()) {
            if (run.request?.enableBrowserControl !== true) continue;
            cancelled = this.cancelRun(run, { notify: true }) || cancelled;
        }
        return cancelled;
    }

    createCancellationReply(run) {
        return {
            action: 'GEMINI_REPLY',
            source: 'sidepanel',
            tabId: run?.request?.sidePanelTabId || null,
            requestId: run?.id || null,
            sessionId: run?.request?.sessionId || null,
            text: REQUEST_CANCELLED_TEXT,
            status: 'cancelled',
            provider: run?.request?.provider || null,
            model: run?.request?.model || null,
        };
    }

    isRunCancelled(run) {
        return !run || run.cancelled || this.activeRuns.get(run.laneKey) !== run;
    }

    handle(request, sendResponse) {
        const requestId =
            typeof request?.requestId === 'string' && request.requestId.trim()
                ? request.requestId.trim()
                : `sidepanel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const laneKey = this.createRunLaneKey(request);
        const scopeKey = this.createRunScopeKey(request, requestId);
        if (request.enableBrowserControl === true) {
            this.cancelBrowserControlRuns();
        }
        const previous = this.activeRuns.get(laneKey);
        if (previous) this.cancelRun(previous, { notify: true });

        const run = {
            request,
            cancelled: false,
            id: requestId,
            laneKey,
            scopeKey,
        };
        request.requestScopeKey = scopeKey;
        this.activeRuns.set(laneKey, run);
        console.info('[Gemini Nexus] SEND_PROMPT received', {
            runId: run.id,
            sessionId: request?.sessionId || null,
            model: request?.model || null,
            enableBrowserControl: request?.enableBrowserControl === true,
            textLen: typeof request?.text === 'string' ? request.text.length : 0,
        });

        (async () => {
            const onUpdate = (partialText, partialThoughts) => {
                // Catch errors if receiver (UI) is closed/unavailable.
                // Tag with source='sidepanel' + a per-run requestId so the
                // broadcast cannot be mistaken for a toolbar quick-ask stream
                // by content/toolbar/stream.js (whose guard
                // `if (request.source && request.source !== 'toolbar') return false`
                // only rejects messages whose source is explicitly non-toolbar;
                // an undefined source previously fell through and leaked
                // sidepanel tokens into every open toolbar ask window).
                chrome.runtime
                    .sendMessage({
                        action: 'GEMINI_STREAM_UPDATE',
                        source: 'sidepanel',
                        tabId: request.sidePanelTabId || null,
                        requestId: run.id,
                        sessionId: request.sessionId || null,
                        text: partialText,
                        thoughts: partialThoughts,
                        liveArtifactsEnabled: request.liveArtifactsEnabled === true,
                    })
                    .catch(() => {});
            };

            try {
                if (request.sessionSnapshot) {
                    const provider = request.provider || (await getStoredProvider());
                    if (provider === 'web') {
                        throw new Error('History editing is not supported for Gemini Web Client.');
                    }
                    const snapshotSaved = await replaceSessionSnapshot(request.sessionSnapshot);
                    if (!snapshotSaved) {
                        throw new Error('Could not save edited session before sending prompt.');
                    }
                    // A history edit invalidates any previously-compressed
                    // summary (it referenced message text/indices that were
                    // just truncated). The snapshot already nulls the
                    // in-memory field, but invalidate explicitly too so a
                    // snapshot-write race cannot leave a stale persisted
                    // summary that prepareManagedContext would later load.
                    if (request.sessionSnapshot?.id) {
                        await invalidateSessionContextSummary(request.sessionSnapshot.id);
                    }
                }

                // AUTO-LOCK: If browser control enabled and no tab locked, lock to active tab
                if (request.enableBrowserControl && this.controlManager) {
                    const targetSidePanelTabId = request.sidePanelTabId || null;
                    this.controlManager.setOwnerSidePanelTabId(targetSidePanelTabId);
                    this.controlManager.setControlTaskTitle(
                        getBrowserControlTaskTitle(request.text)
                    );
                    const currentLock = this.controlManager.getTargetTabId();
                    if (!currentLock) {
                        await this.controlManager.enableControl({
                            createDefaultTab: request.hostIsTab === true && !targetSidePanelTabId,
                        });
                        const lockedTabId = this.controlManager.getTargetTabId();
                        if (lockedTabId) {
                            try {
                                const tab = await chrome.tabs.get(lockedTabId);
                                // Notify UI to update the Tab Switcher icon so user knows which tab is locked
                                chrome.runtime
                                    .sendMessage({
                                        action: 'TAB_LOCKED',
                                        tabId: targetSidePanelTabId,
                                        tab: toControlTabSummary(tab),
                                    })
                                    .catch(() => {});
                            } catch {
                                // 静默降级:locked tab 已关闭时跳过通知
                            }
                        }
                    }
                }

                // A send initiated from the preview modal carries the exact
                // page/tool/system snapshot that was reviewed. Reuse it so
                // the source page cannot silently change between preview and
                // send. Normal sends still build the prompt at send time.
                const preparedPrompt = applyPreparedPromptSnapshot(request);
                const executionRequest = preparedPrompt?.request || request;
                const buildResult =
                    preparedPrompt?.buildResult || (await this.builder.build(request));
                const systemInstruction = buildResult.systemInstruction;
                let currentPromptText = buildResult.userPrompt;
                let currentHistoryText =
                    executionRequest.historyPromptText ?? executionRequest.text;
                const continuationLanguage = detectPromptLanguage(request.text);

                let currentFiles = executionRequest.files;

                let loopCount = 0;
                let narrationNudges = 0;
                // maxLoops == 0 historically meant "unlimited" (Infinity). That is
                // dangerous: a model stuck in a tool-calling loop (repeatedly
                // retrying a failing action, or oscillating between take_snapshot
                // and click) would run forever, consuming API quota and holding the
                // debugger attached. We now cap the default at a generous bound so
                // well-behaved agentic tasks still complete, but runaway loops stop.
                // Callers can still request a higher explicit cap via request.maxLoops.
                const DEFAULT_MAX_LOOPS = 30;
                const reqLoops = request.maxLoops !== undefined ? request.maxLoops : 0;
                const MAX_LOOPS = reqLoops === 0 ? DEFAULT_MAX_LOOPS : reqLoops;

                let keepLooping = true;

                // --- AUTOMATED FEEDBACK LOOP ---
                while (keepLooping && loopCount < MAX_LOOPS) {
                    if (this.isRunCancelled(run)) break;

                    const result = await this.sessionManager.handleSendPrompt(
                        {
                            ...executionRequest,
                            text: currentPromptText,
                            historyPromptText: currentHistoryText,
                            systemInstruction,
                            files: currentFiles,
                        },
                        onUpdate
                    );

                    if (this.isRunCancelled(run)) break;

                    if (!result || result.status !== 'success') {
                        // If error, notify UI and break loop
                        if (result) {
                            chrome.runtime
                                .sendMessage({
                                    ...result,
                                    source: 'sidepanel',
                                    tabId: request.sidePanelTabId || null,
                                    requestId: run.id,
                                    provider: request.provider || null,
                                    model: request.model || null,
                                })
                                .catch(() => {});
                            // Persist error rows so reload/history export matches what
                            // the user saw (UI already saved the optimistic user message).
                            await this.persistTerminalError(request, result);
                        }
                        break;
                    }

                    const { toolResult, pendingNativeCalls } = await executePendingToolResult({
                        result,
                        request,
                        loopCount,
                        toolExecutor: this.toolExecutor,
                        onUpdate,
                    });

                    if (this.isRunCancelled(run)) break;

                    if (toolResult) {
                        // Feed tool output back to the model and continue the loop.
                        loopCount++;
                        const allToolFiles = getToolResultsFiles(
                            toolResult.results || [toolResult]
                        );
                        currentFiles = allToolFiles; // Send new files if any, or clear previous files

                        const outputForModel = await injectBrowserControlSnapshot({
                            toolResult,
                            outputForModel: toolResult.outputForModel,
                            request,
                            controlManager: this.controlManager,
                        });

                        const isOfficialFunctionResponse =
                            Array.isArray(toolResult.officialResponseParts) &&
                            toolResult.officialResponseParts.length > 0;

                        const nextToolResult = isOfficialFunctionResponse
                            ? updateBrowserControlFunctionResponses(toolResult, outputForModel)
                            : toolResult;

                        // Format observation for the model. Official native function
                        // calls use functionResponse parts instead of synthetic text.
                        currentPromptText = isOfficialFunctionResponse
                            ? ''
                            : buildToolContinuationPrompt(
                                  toolResult.toolName,
                                  outputForModel,
                                  continuationLanguage
                              );

                        // Save "User" message (Tool Output) to history to keep context in sync
                        // NOTE: We do NOT save the massive auto-snapshot text to the user history to keep the UI clean.
                        const persistedHistoryText = await persistToolOutputMessages({
                            request,
                            result,
                            toolResult: nextToolResult,
                            loopCount,
                            pendingNativeCalls,
                            sendRuntimeMessage,
                        });
                        if (persistedHistoryText !== null) {
                            currentHistoryText = persistedHistoryText;
                        }

                        if (isOfficialFunctionResponse) {
                            currentFiles = [];
                            request.officialUserParts = nextToolResult.officialResponseParts;
                            request.officialFunctionResponseBatchId =
                                nextToolResult.officialResponseBatchId;
                        } else {
                            request.officialUserParts = null;
                            request.officialFunctionResponseBatchId = null;
                        }

                        // === RATE LIMIT MITIGATION ===
                        // Wait 2-4 seconds before sending the next request.
                        // This prevents "No valid response" errors caused by rapid-fire requests.
                        await delay(2000 + Math.random() * 2000);

                        if (this.isRunCancelled(run)) break;
                    } else if (
                        request.enableBrowserControl === true &&
                        narrationNudges < MAX_NARRATION_NUDGES &&
                        looksLikeUnexecutedBrowserActionPlan(result?.text)
                    ) {
                        // Model described the next browser action but emitted no
                        // tool-call JSON. Nudge once instead of ending the loop.
                        narrationNudges++;
                        loopCount++;

                        const intermediate = createNarrationIntermediateAiResult(result);
                        if (request.sessionId) {
                            await appendAiMessageIfDisplayable(request.sessionId, intermediate);
                        }
                        chrome.runtime
                            .sendMessage({
                                action: 'AGENT_INTERMEDIATE_MESSAGE',
                                source: 'sidepanel',
                                tabId: request.sidePanelTabId || null,
                                requestId: run.id,
                                sessionId: request.sessionId || null,
                                text: intermediate.text || '',
                                thoughts: intermediate.thoughts || null,
                                suppressCopy: true,
                            })
                            .catch(() => {});

                        currentPromptText = buildNarrationNudgePrompt(continuationLanguage);
                        currentHistoryText = intermediate.text || result?.text || '';
                        currentFiles = [];
                        request.officialUserParts = null;
                        request.officialFunctionResponseBatchId = null;

                        await delay(1500 + Math.random() * 1500);
                        if (this.isRunCancelled(run)) break;
                    } else {
                        // No tool execution, final answer reached.
                        // Only final replies are persisted and sent as GEMINI_REPLY.
                        // Intermediate tool-call JSON is consumed by the loop and should not
                        // terminate the UI streaming state.
                        const finalResult = {
                            ...result,
                            source: 'sidepanel',
                            tabId: request.sidePanelTabId || null,
                            liveArtifactsEnabled: request.liveArtifactsEnabled === true,
                            provider: request.provider || null,
                            model: request.model || null,
                        };

                        if (request.sessionId) {
                            await appendAiMessage(request.sessionId, finalResult);
                        }

                        chrome.runtime
                            .sendMessage({ ...finalResult, requestId: run.id })
                            .catch(() => {});
                        keepLooping = false;
                    }
                }

                // If the loop exhausted the step cap without the model emitting a
                // final (tool-free) answer, surface a clear error instead of
                // silently finalizing with whatever the last intermediate state was.
                if (keepLooping && loopCount >= MAX_LOOPS) {
                    throw new Error(
                        'Browser-control tool loop reached the maximum number of steps (' +
                            MAX_LOOPS +
                            ') without a final answer.'
                    );
                }
            } catch (error) {
                console.error('Prompt loop error:', error);
                if (!this.isRunCancelled(run)) {
                    const { kind: errorKind, retryable } = classifyProviderError(error);
                    const errorResult = {
                        action: 'GEMINI_REPLY',
                        source: 'sidepanel',
                        tabId: request.sidePanelTabId || null,
                        requestId: run.id,
                        sessionId: request.sessionId || null,
                        text: 'Error: ' + error.message,
                        status: 'error',
                        errorKind,
                        retryable,
                        provider: request.provider || null,
                        model: request.model || null,
                    };
                    chrome.runtime.sendMessage(errorResult).catch(() => {});
                    await this.persistTerminalError(request, errorResult);
                }
            } finally {
                if (this.activeRuns.get(run.laneKey) === run) {
                    this.activeRuns.delete(run.laneKey);
                }
                sendResponse({ status: 'completed' });
            }
        })();
        return true;
    }

    /**
     * Persist a terminal error as an AI history row so reloads / bridge
     * /records match the bubble the user saw (user row is optimistic-saved
     * before SEND_PROMPT).
     */
    async persistTerminalError(request, result) {
        if (!request?.sessionId || !result || result.status !== 'error') return;
        const text = typeof result.text === 'string' ? result.text.trim() : '';
        if (!text) return;
        try {
            await appendAiMessage(request.sessionId, {
                text,
                thoughts: null,
                sources: null,
                images: null,
                suppressCopy: true,
                context: result.context || null,
            });
        } catch (error) {
            console.warn('[PromptHandler] Failed to persist error history:', error);
        }
    }
}
