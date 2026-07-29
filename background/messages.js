import { SessionMessageHandler } from './handlers/session/index.js';
import { UIMessageHandler } from './handlers/ui.js';

export function forwardPageContextInvalidation(request, sender) {
    if (request?.action !== 'CONTENT_PAGE_CONTEXT_INVALIDATED') return false;

    const tabId = Number.isInteger(sender?.tab?.id) ? sender.tab.id : null;
    chrome.runtime
        .sendMessage({
            action: 'PAGE_CONTEXT_INVALIDATED',
            adapter: request.adapter || null,
            conversationId: request.conversationId || null,
            reason: request.reason || null,
            tabId,
        })
        .catch(() => {});
    return true;
}

/**
 * Sets up the global runtime message listener.
 * @param {GeminiSessionManager} sessionManager
 * @param {ImageHandler} imageHandler
 * @param {BrowserControlManager} controlManager
 * @param {McpRemoteManager} mcpManager
 * @param {LogManager} logManager
 * @param {SidePanelScopeManager} sidePanelScopeManager
 */
export function setupMessageListener(
    sessionManager,
    imageHandler,
    controlManager,
    mcpManager,
    logManager,
    sidePanelScopeManager
) {
    const sessionHandler = new SessionMessageHandler(
        sessionManager,
        imageHandler,
        controlManager,
        mcpManager
    );
    const uiHandler = new UIMessageHandler(
        imageHandler,
        controlManager,
        mcpManager,
        sidePanelScopeManager,
        sessionHandler
    );

    // Abort any in-flight quick-ask when its content-script tab is closed,
    // so the upstream provider fetch does not keep streaming into a dead tab.
    chrome.tabs.onRemoved.addListener((tabId) => {
        sessionHandler.cancelQuickAskForTab(tabId);
        sessionHandler.cancelSidePanelRun(tabId);
    });

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (forwardPageContextInvalidation(request, sender)) {
            sendResponse({ status: 'forwarded' });
            return false;
        }

        if (request.action === 'GET_LOGS') {
            logManager
                .getExportSnapshot()
                .then((snapshot) => sendResponse(snapshot))
                .catch((error) =>
                    sendResponse({
                        logs: [],
                        diagnostics: {
                            exportedAt: new Date().toISOString(),
                            exportError: error?.message || String(error),
                        },
                    })
                );
            return true;
        }

        // Delegate to Session Handler (Prompt, Context, Quick Ask, Browser Control)
        if (sessionHandler.handle(request, sender, sendResponse)) {
            return true;
        }

        // Delegate to UI Handler (Image, Capture, Sidepanel)
        if (uiHandler.handle(request, sender, sendResponse)) {
            return true;
        }

        return false;
    });
}
