import { PromptHandler } from './prompt_handler.js';
import { QuickAskHandler } from './quick_ask_handler.js';
import { PromptPreviewHandler } from './prompt_preview_handler.js';
import { ContextHandler } from './context_handler.js';
import { TtsHandler } from './tts_handler.js';

export class SessionMessageHandler {
    constructor(sessionManager, imageHandler, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.promptHandler = new PromptHandler(sessionManager, controlManager, mcpManager);
        this.quickAskHandler = new QuickAskHandler(sessionManager, imageHandler);
        this.promptPreviewHandler = new PromptPreviewHandler(
            sessionManager,
            controlManager,
            mcpManager
        );
        this.contextHandler = new ContextHandler(sessionManager);
        this.ttsHandler = new TtsHandler(sessionManager);
    }

    handle(request, sender, sendResponse) {
        // --- PROMPT EXECUTION ---
        if (request.action === 'SEND_PROMPT') {
            return this.promptHandler.handle(request, sendResponse);
        }

        if (request.action === 'PREVIEW_PROMPT') {
            return this.promptPreviewHandler.handle(request, sendResponse);
        }

        // --- QUICK ASK (CONTENT SCRIPT) ---
        if (request.action === 'QUICK_ASK') {
            this.quickAskHandler.handleQuickAsk(request, sender).finally(() => {
                sendResponse({ status: 'completed' });
            });
            return true;
        }

        // --- QUICK ASK IMAGE ---
        if (request.action === 'QUICK_ASK_IMAGE') {
            this.quickAskHandler.handleQuickAskImage(request, sender).finally(() => {
                sendResponse({ status: 'completed' });
            });
            return true;
        }

        if (this.ttsHandler.handle(request, sendResponse)) {
            return true;
        }

        // --- CONTROL ---
        if (request.action === 'CANCEL_PROMPT') {
            const cancelled = this.promptHandler.cancel(
                {
                    sidePanelTabId: request.sidePanelTabId,
                    sessionId: request.sessionId,
                    requestId: request.requestId,
                },
                { notify: false }
            );
            sendResponse({ status: cancelled ? 'cancelled' : 'no_active_request' });
            return false;
        }

        // --- CONTEXT ---
        if (request.action === 'SET_CONTEXT') {
            return this.contextHandler.handleSetContext(request, sendResponse);
        }

        if (request.action === 'RESET_CONTEXT') {
            return this.contextHandler.handleResetContext(request, sendResponse);
        }

        return false;
    }

    // Called when the side panel is closed mid-stream. Aborts the upstream
    // provider fetch so tokens/quota are not wasted streaming into a closed
    // panel, and stops the prompt loop. (Side-panel SEND_PROMPT runs are not
    // tied to a content-script tab, so tab-close does not cover them.)
    cancelSidePanelRun(tabId) {
        return this.promptHandler.cancelSidePanelTab(tabId, { notify: false });
    }

    // Called when a content-script tab is closed mid-quick-ask. Aborts the
    // upstream fetch for that run so it does not stream into a dead tab.
    cancelQuickAskForTab(tabId) {
        return this.quickAskHandler.cancelForTab(tabId);
    }
}
