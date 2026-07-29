// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../core/session_manager.js';
import { AppController } from './app_controller.js';
import {
    saveContextSettingsToStorage,
    savePageContextSelectionPreferencesToStorage,
    saveSessionsToStorage,
    sendToBackground,
} from '../../shared/messaging/index.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(),
}));

vi.mock('../render/context_compression.js', () => ({
    appendContextCompressionNotice: vi.fn(),
}));

vi.mock('../../shared/dom/crop_image.js', () => ({
    cropImage: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({
    downloadTextFile: vi.fn(),
    saveGroupsToStorage: vi.fn(),
    saveContextSettingsToStorage: vi.fn(),
    savePageContextSelectionPreferencesToStorage: vi.fn(),
    saveSessionsToStorage: vi.fn(),
    saveSystemPromptPresetsToStorage: vi.fn(),
    saveComposerToolLayoutToStorage: vi.fn(),
    sendToBackground: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function createUi() {
    const inputFn = document.createElement('textarea');
    inputFn.focus = vi.fn();

    return {
        chat: {
            togglePageContext: vi.fn(),
            toggleLiveArtifacts: vi.fn(),
            setCodeBlockPreferences: vi.fn(),
            setAdditionalSendableCheck: vi.fn(),
            syncSendEnabled: vi.fn(),
        },
        clearChatHistory: vi.fn(),
        historyDiv: document.createElement('div'),
        inputFn,
        modelSelect: { value: 'gemini-test' },
        getSelectedModelRoute: vi.fn(() => null),
        renderHistoryList: vi.fn(),
        resetInput: vi.fn(),
        getChatScrollState: vi.fn(() => ({ scrollTop: 120, isNearBottom: false })),
        restoreChatScrollState: vi.fn(),
        scrollToBottom: vi.fn(),
        settings: {
            connectionData: { provider: 'web' },
            updateContextSettings: vi.fn(),
            updateConnectionSettings: vi.fn(),
            updateSidebarBehavior: vi.fn(),
            updateSidePanelScope: vi.fn(),
            updateRuntimeDiagnostics: vi.fn(),
        },
        setBrowserControlVisible: vi.fn(),
        setPageContextAvailable: vi.fn(),
        setPageContextStatus: vi.fn(),
        clearPageContextStatus: vi.fn(),
        setPageContextSelectionCallbacks: vi.fn(),
        showAttachmentFeedback: vi.fn(),
        setLoading: vi.fn(),
        updateBrowserControlState: vi.fn(),
        updateWebThinkingToggle: vi.fn(),
        setBrowserControlCallbacks: vi.fn(),
        updateModelList: vi.fn((settings, route) => route),
        openTabSelector: vi.fn(),
        updateStatus: vi.fn(),
    };
}

function createAppHarness() {
    const sessionManager = new SessionManager();
    const ui = createUi();
    const imageManager = {
        getFiles: vi.fn(() => []),
        clearFile: vi.fn(),
    };
    const app = new AppController(sessionManager, ui, imageManager);
    return { app, sessionManager, ui };
}

function restoreEvent(payload) {
    return {
        data: {
            action: 'RESTORE_SESSIONS',
            payload,
        },
    };
}

function realSession(overrides = {}) {
    return {
        id: 'real',
        title: 'Real chat',
        timestamp: 100,
        messages: [{ role: 'user', text: 'Hello' }],
        context: null,
        ...overrides,
    };
}

describe('AppController session restore behavior', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    });

    it('restores a valid remembered-tab bound session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'real';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));

        expect(sessionManager.currentSessionId).toBe('real');
        expect(app.boundSessionId).toBe('real');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('falls back to draft when a remembered-tab binding points to a removed blank session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'blank';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(
            restoreEvent([
                {
                    id: 'blank',
                    title: 'New Chat',
                    timestamp: 200,
                    messages: [],
                },
                realSession(),
            ])
        );

        expect(sessionManager.currentSessionId).toBeNull();
        expect(sessionManager.sessions).toEqual([expect.objectContaining({ id: 'real' })]);
        expect(saveSessionsToStorage).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            { type: 'pruneSessions' }
        );
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: null,
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('restores the active tab binding after sessions are already loaded', async () => {
        const { app, sessionManager } = createAppHarness();
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        expect(sessionManager.currentSessionId).toBeNull();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
        });

        expect(app.currentTabId).toBe(123);
        expect(sessionManager.currentSessionId).toBe('real');
    });

    it('updates page-context availability from restored tab context', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: 123 },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(true);

        app.pageContextActive = true;
        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: null },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(false);
        expect(app.pageContextActive).toBe(false);
        expect(ui.chat.togglePageContext).toHaveBeenCalledWith(false);
    });

    it('keeps ChatGPT page context status persistent with diagnostic counts', async () => {
        const { app, ui } = createAppHarness();
        app.pageContextActive = true;
        app.currentTabId = 123;
        app.currentTabUrl = 'https://chatgpt.com/c/example';
        app.currentTabTitle = 'Example';

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'PAGE_CONTEXT_RESULT',
                    adapter: 'chatgpt',
                    length: 81916,
                    assetCount: 2,
                    complete: true,
                    metadata: {
                        messageCount: 21,
                        totalMessageCount: 115,
                        questionAnswerRoundCount: 10,
                        totalQuestionAnswerRoundCount: 58,
                        userMessageCount: 58,
                        assistantMessageCount: 57,
                    },
                    selection: { mode: 'recent', count: 10, roleMode: 'all' },
                    units: [{ id: 'round-1', index: 1 }],
                    snapshotKey: 'snapshot-1',
                },
            },
        });

        expect(ui.setPageContextStatus).toHaveBeenCalledWith(
            expect.stringContaining('chatGptConversationSelectionPersistent'),
            expect.objectContaining({
                adapter: 'chatgpt',
                page: expect.objectContaining({ tabId: 123 }),
                content: expect.objectContaining({ messageCount: 21, totalMessageCount: 115 }),
                sourceSelection: expect.objectContaining({
                    current: expect.objectContaining({ mode: 'recent', count: 10 }),
                }),
            })
        );
        expect(ui.settings.updateRuntimeDiagnostics).toHaveBeenCalledWith(
            expect.objectContaining({ pageContext: expect.any(Object) })
        );
        expect(savePageContextSelectionPreferencesToStorage).not.toHaveBeenCalled();
    });

    it('keeps the saved count after a shorter conversation result', async () => {
        const { app } = createAppHarness();
        app.pageContextActive = true;
        app.currentTabUrl = 'https://chatgpt.com/c/example';
        app.pageContextSelectionPreferences = {
            chatgpt: {
                mode: 'recent',
                count: 10,
                roleMode: 'all',
                start: 1,
                end: 1,
                unitIds: [],
            },
            discourse: {
                mode: 'top-liked',
                count: 30,
                minLikes: 1,
                author: '',
                keyword: '',
                unitIds: [],
                manualSort: 'floor',
                includeReplyAncestors: false,
            },
        };

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'PAGE_CONTEXT_RESULT',
                    adapter: 'chatgpt',
                    length: 1000,
                    metadata: {
                        messageCount: 12,
                        totalMessageCount: 12,
                        questionAnswerRoundCount: 6,
                        totalQuestionAnswerRoundCount: 6,
                    },
                    selection: { mode: 'recent', count: 6, roleMode: 'all' },
                    units: [],
                    snapshotKey: 'short-conversation',
                },
            },
        });

        expect(app.pageContextSelectionPreferences.chatgpt.count).toBe(10);
        expect(savePageContextSelectionPreferencesToStorage).not.toHaveBeenCalled();
    });

    it('invalidates an open request preview when the source conversation changes', async () => {
        const { app } = createAppHarness();
        app.pageContextActive = true;
        app.currentTabId = 123;
        app.currentTabUrl = 'https://chatgpt.com/c/example';
        app.pageContextSnapshotKey = 'snapshot-1';
        app.lastPageContextDiagnostics = {
            adapter: 'chatgpt',
            sourceSelection: { snapshotKey: 'snapshot-1' },
        };
        const invalidateSpy = vi.spyOn(app, 'invalidatePromptPreview');

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'PAGE_CONTEXT_INVALIDATED',
                    adapter: 'chatgpt',
                    tabId: 123,
                    reason: 'conversation-mutation',
                },
            },
        });

        expect(app.pageContextSnapshotKey).toBeNull();
        expect(app.lastPageContextDiagnostics.sourceSelection.stale).toBe(true);
        expect(invalidateSpy).toHaveBeenCalled();
    });

    it('ignores source invalidation from another tab', async () => {
        const { app } = createAppHarness();
        app.pageContextActive = true;
        app.currentTabId = 123;
        app.currentTabUrl = 'https://chatgpt.com/c/example';
        app.pageContextSnapshotKey = 'snapshot-1';
        const invalidateSpy = vi.spyOn(app, 'invalidatePromptPreview');

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'PAGE_CONTEXT_INVALIDATED',
                    adapter: 'chatgpt',
                    tabId: 456,
                    reason: 'conversation-mutation',
                },
            },
        });

        expect(app.pageContextSnapshotKey).toBe('snapshot-1');
        expect(invalidateSpy).not.toHaveBeenCalled();
    });

    it('shows a persistent LinuxDo selection summary with floor counts', async () => {
        const { app, ui } = createAppHarness();
        app.pageContextActive = true;
        app.currentTabId = 456;
        app.currentTabUrl = 'https://linux.do/t/example/123';
        app.currentTabTitle = 'Example topic';

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'PAGE_CONTEXT_RESULT',
                    adapter: 'discourse',
                    length: 26300,
                    assetCount: 3,
                    complete: true,
                    metadata: {
                        siteName: 'LinuxDo',
                        topicId: '123',
                        selectedPostCount: 18,
                        selectedReplyPostCount: 17,
                        totalPostCount: 146,
                    },
                    selection: { mode: 'top-liked', count: 30 },
                    units: [{ id: 'post-1', index: 1, isOp: true }],
                    snapshotKey: 'topic-123:146',
                },
            },
        });

        expect(ui.setPageContextStatus).toHaveBeenCalledWith(
            expect.stringContaining('discourseTopicSelectionPersistent'),
            expect.objectContaining({
                adapter: 'discourse',
                content: expect.objectContaining({ selectedPostCount: 18, totalPostCount: 146 }),
                sourceSelection: expect.objectContaining({
                    current: expect.objectContaining({ mode: 'top-liked', count: 30 }),
                }),
            })
        );
    });

    it('restores saved groups and rerenders history after sessions are loaded', async () => {
        const { app, sessionManager, ui } = createAppHarness();

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.renderHistoryList.mockClear();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_GROUPS',
                payload: [{ id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false }],
            },
        });

        expect(sessionManager.groups).toEqual([
            { id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false },
        ]);
        expect(ui.renderHistoryList).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            [expect.objectContaining({ id: 'group-1' })],
            sessionManager.currentSessionId,
            expect.objectContaining({ onAddGroup: expect.any(Function) }),
            { isGenerating: false, generatingSessionId: null }
        );
    });

    it('rerenders the current chat when storage updates add an AI reply', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        const markRendered = vi.spyOn(app.messageHandler, 'markSessionRenderedFromStorage');
        app.sidePanelScope = 'remembered_tabs';
        sessionManager.setSessions([realSession()]);
        sessionManager.setCurrentId('real');

        await app.handleIncomingMessage(
            restoreEvent([
                realSession({
                    messages: [
                        { role: 'user', text: 'Hello' },
                        { role: 'ai', text: 'Hi there' },
                    ],
                }),
            ])
        );

        expect(sessionManager.currentSessionId).toBe('real');
        expect(ui.clearChatHistory).toHaveBeenCalled();
        expect(ui.getChatScrollState).toHaveBeenCalled();
        expect(ui.restoreChatScrollState).toHaveBeenCalledWith({
            scrollTop: 120,
            isNearBottom: false,
        });
        expect(ui.scrollToBottom).not.toHaveBeenCalled();
        expect(markRendered).toHaveBeenCalledWith('real', 2);
    });

    it('saves model changes with the active provider so OpenAI selection can persist separately', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData.provider = 'openai';

        app.handleModelChange('openai', 'gpt-5');

        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_MODEL',
                payload: {
                    provider: 'openai',
                    model: 'gpt-5',
                },
            },
            '*'
        );
    });

    it('toggles Gemini Web thinking between high and the model fast level', () => {
        const { app, ui } = createAppHarness();
        ui.modelSelect.value = 'cf41b0e0dd7d53e5';
        ui.getSelectedModelRoute.mockReturnValue({
            provider: 'web',
            model: 'cf41b0e0dd7d53e5',
        });
        ui.settings.connectionData = { provider: 'web', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(ui.settings.connectionData.webThinkingLevel).toBe('minimal');
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData, {
            provider: 'web',
            model: 'cf41b0e0dd7d53e5',
        });
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'minimal',
            },
            '*'
        );

        app.handleWebThinkingToggle();

        expect(ui.settings.connectionData.webThinkingLevel).toBe('high');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'high',
            },
            '*'
        );
    });

    it('does not toggle Web thinking for non-Web providers', () => {
        const { app, ui } = createAppHarness();
        ui.getSelectedModelRoute.mockReturnValue({ provider: 'official', model: 'gemini-test' });
        ui.settings.connectionData = { provider: 'official', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(window.parent.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SAVE_WEB_THINKING_LEVEL' }),
            '*'
        );
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData, {
            provider: 'official',
            model: 'gemini-test',
        });
    });

    it('toggles Live Artifacts mode and updates the chat tool state', () => {
        const { app, ui } = createAppHarness();

        app.toggleLiveArtifacts();

        expect(app.liveArtifactsEnabled).toBe(true);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenCalledWith(true);

        app.toggleLiveArtifacts(false);

        expect(app.liveArtifactsEnabled).toBe(false);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenLastCalledWith(false);
    });

    it('formats Live Artifact follow-up payloads and sends them back into the current chat', async () => {
        const { app } = createAppHarness();
        const sendText = vi.spyOn(app.prompt, 'sendText').mockResolvedValue();

        await app.handleLiveArtifactFollowUp({
            instruction: '继续细化第二个方案',
            title: '方案矩阵',
            state: { selected: 'B' },
        });

        expect(sendText).toHaveBeenCalledWith(
            expect.stringContaining('请根据 Live Artifact 中的交互选择继续处理。')
        );
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('继续细化第二个方案'));
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('"selected": "B"'));
    });

    it('sends the standalone host flag when enabling browser control', () => {
        const { app, ui } = createAppHarness();

        app.setHostContext({ isTab: true });
        app.toggleBrowserControl(true);

        expect(app.browserControlActive).toBe(true);
        expect(ui.setBrowserControlVisible).toHaveBeenCalledWith(true);
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });
    });

    it('rolls back optimistic browser control UI when background enable fails', async () => {
        const { app, ui } = createAppHarness();
        const button = document.createElement('button');
        button.id = 'browser-control-btn';
        document.body.appendChild(button);

        app.toggleBrowserControl(true);
        expect(app.browserControlActive).toBe(true);
        expect(button.classList.contains('active')).toBe(true);

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                    enabled: true,
                    status: 'error',
                    error: 'No controllable browser tab is selected.',
                },
            },
        });

        expect(app.browserControlActive).toBe(false);
        expect(button.classList.contains('active')).toBe(false);
        expect(ui.setBrowserControlVisible).toHaveBeenLastCalledWith(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('No controllable browser tab is selected.');
    });

    it('shows generic background request errors from the side panel bridge', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BACKGROUND_REQUEST_ERROR',
                    requestAction: 'GET_OPEN_TABS',
                    error: 'Side panel unavailable',
                },
            },
        });

        expect(ui.updateStatus).toHaveBeenCalledWith('Side panel unavailable');
    });

    it('shows open-tabs result errors instead of opening an empty selector', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'OPEN_TABS_RESULT',
                    tabs: [],
                    lockedTabId: 1,
                    error: 'Tabs unavailable',
                },
            },
        });

        expect(ui.updateStatus).toHaveBeenCalledWith('Tabs unavailable');
        expect(ui.openTabSelector).not.toHaveBeenCalled();
    });

    it('forwards locked tab updates to the browser control bar state', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'TAB_LOCKED',
                    attached: true,
                    tab: {
                        id: 7,
                        title: 'OpenAI News',
                        url: 'https://openai.com/news/',
                        controllable: true,
                    },
                },
            },
        });

        expect(ui.updateBrowserControlState).toHaveBeenCalledWith({
            attached: true,
            tab: {
                id: 7,
                title: 'OpenAI News',
                url: 'https://openai.com/news/',
                controllable: true,
            },
        });
    });

    it('ignores malformed incoming window messages', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({ data: null });
        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: null,
            },
        });

        expect(ui.updateBrowserControlState).not.toHaveBeenCalled();
        expect(ui.updateStatus).not.toHaveBeenCalled();
    });

    it('restores code block display preferences into the chat controller', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_CODE_BLOCK_PREFERENCES',
                payload: { htmlView: 'render', wrapEnabled: true },
            },
        });

        expect(ui.chat.setCodeBlockPreferences).toHaveBeenCalledWith({
            htmlView: 'render',
            wrapEnabled: true,
        });
    });
});

describe('AppController per-session provider routes', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    });

    it('stores provider and model on the current session without replacing the global provider', () => {
        const { app, sessionManager, ui } = createAppHarness();
        const session = sessionManager.createSession({ provider: 'web', model: 'web-model' });
        session.messages.push({ role: 'user', text: 'hello' });
        ui.settings.connectionData = {
            provider: 'web',
            openaiBaseUrl: 'https://example.test/v1',
            openaiModel: 'custom-model',
        };

        app.handleModelChange('openai', 'custom-model');

        expect(session.route).toEqual({ provider: 'openai', model: 'custom-model' });
        expect(ui.settings.connectionData.provider).toBe('web');
        expect(saveSessionsToStorage).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
                type: 'updateSessionMetadata',
                sessionId: session.id,
                fields: ['route'],
            })
        );
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_MODEL',
                payload: { provider: 'openai', model: 'custom-model' },
            },
            '*'
        );
    });

    it('replaces a deleted session model with an available route and removes the stale route', () => {
        const { app, sessionManager, ui } = createAppHarness();
        const session = sessionManager.createSession({
            provider: 'openai',
            model: 'deleted-model',
        });
        session.messages.push({ role: 'user', text: 'hello' });

        const select = document.createElement('select');
        const option = document.createElement('option');
        option.value = 'remaining-model';
        option.dataset.provider = 'openai';
        option.dataset.model = 'remaining-model';
        option.dataset.providerLabel = 'OpenAI Compatible API';
        option.dataset.modelLabel = 'remaining-model';
        select.appendChild(option);
        select.selectedIndex = 0;
        ui.modelSelect = select;
        ui.updateModelList.mockReturnValue({
            provider: 'openai',
            model: 'remaining-model',
        });

        app.syncChatRouteUi(session.route);

        expect(session.route).toEqual({ provider: 'openai', model: 'remaining-model' });
        expect(saveSessionsToStorage).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
                type: 'updateSessionMetadata',
                sessionId: session.id,
                fields: ['route'],
            })
        );
        expect(ui.updateStatus).toHaveBeenCalledWith('modelRouteFallback');
    });

    it('uses a draft route before the first session is created', () => {
        const { app, sessionManager } = createAppHarness();

        app.handleModelChange('official', 'gemini-official');

        expect(sessionManager.currentSessionId).toBeNull();
        expect(app.draftChatRoute).toEqual({
            provider: 'official',
            model: 'gemini-official',
        });
    });
});

describe('AppController source and conversation-memory integration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    });

    it('restores adapter-specific source ranges when page context is enabled', () => {
        const { app } = createAppHarness();
        app.currentTabUrl = 'https://chatgpt.com/c/example';
        app.pageContextSelectionPreferences = {
            chatgpt: { mode: 'recent', count: 6, roleMode: 'all', unitIds: [] },
            discourse: { mode: 'top-liked', count: 30, unitIds: [] },
        };

        app.togglePageContext();

        expect(sendToBackground).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'CHECK_PAGE_CONTEXT',
                selection: expect.objectContaining({ mode: 'recent', count: 6 }),
            })
        );
    });

    it('shows API memory range and saves memory changes without truncating source', () => {
        const { app, ui } = createAppHarness();
        ui.getSelectedModelRoute.mockReturnValue({ provider: 'official', model: 'gemini-test' });
        app.pageContextActive = true;
        app.pageContextSourceStatusText = 'ChatGPT · recent 10';
        app.pageContextCharacterCount = 70000;
        app.lastPageContextDiagnostics = { adapter: 'chatgpt' };

        app.applyConversationMemorySettings({ mode: 'recent', recentTurns: 7 });

        expect(saveContextSettingsToStorage).toHaveBeenCalledWith({
            mode: 'recent',
            recentTurns: 7,
        });
        expect(ui.setPageContextStatus).toHaveBeenCalledWith(
            'ChatGPT · recent 10',
            expect.objectContaining({
                conversationMemory: expect.objectContaining({
                    mode: 'recent',
                    recentTurns: 7,
                    effective: true,
                }),
                sourceBudget: expect.objectContaining({ isLong: true }),
            })
        );
    });

    it('refreshes provider, model, and memory state together for Gemini Web', () => {
        const { app, ui } = createAppHarness();
        ui.getSelectedModelRoute.mockReturnValue({ provider: 'web', model: 'gemini-web' });
        app.pageContextActive = true;
        app.pageContextSourceStatusText = 'ChatGPT · recent 10';
        app.pageContextCharacterCount = 12000;
        app.lastPageContextDiagnostics = {
            adapter: 'chatgpt',
            requestContext: { provider: 'official', model: 'stale-model' },
            conversationMemory: { provider: 'official', mode: 'recent', recentTurns: 3 },
        };

        app.refreshPageContextStatus();

        expect(ui.setPageContextStatus).toHaveBeenCalledWith(
            'ChatGPT · recent 10',
            expect.objectContaining({
                requestContext: expect.objectContaining({
                    provider: 'web',
                    model: 'gemini-web',
                    pageContextActive: true,
                }),
                conversationMemory: expect.objectContaining({
                    provider: 'web',
                    effective: false,
                    mode: 'summary',
                    recentTurns: 10,
                    status: 'conversationMemoryWebStatus',
                }),
                sourceBudget: expect.objectContaining({
                    characterCount: 12000,
                    isLong: false,
                }),
            })
        );
    });

    it('uses one refresh path for model changes and invalidates an open request preview', () => {
        const { app, ui } = createAppHarness();
        app.pageContextActive = true;
        app.pageContextSourceStatusText = 'ChatGPT · recent 10';
        app.pageContextCharacterCount = 12000;
        app.lastPageContextDiagnostics = { adapter: 'chatgpt' };
        const invalidateSpy = vi.spyOn(app, 'invalidatePromptPreview');
        ui.getSelectedModelRoute.mockReturnValue({ provider: 'openai', model: 'gpt-5' });

        app.handleModelChange('openai', 'gpt-5');

        expect(ui.setPageContextStatus).toHaveBeenCalledWith(
            'ChatGPT · recent 10',
            expect.objectContaining({
                requestContext: expect.objectContaining({ provider: 'openai', model: 'gpt-5' }),
                conversationMemory: expect.objectContaining({
                    provider: 'openai',
                    effective: true,
                }),
            })
        );
        expect(invalidateSpy).toHaveBeenCalledTimes(1);
    });
});
