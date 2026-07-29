// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../core/session_manager.js';
import { PromptController } from './prompt.js';
import { appendMessage } from '../render/message.js';
import { saveSessionsToStorage, sendToBackground } from '../../shared/messaging/index.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({
    saveSessionsToStorage: vi.fn(),
    sendToBackground: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function createPromptHarness({
    text = 'Hello',
    files = [],
    liveArtifactsEnabled = false,
    provider = 'official',
    model = 'gemini-test',
} = {}) {
    const sessionManager = new SessionManager();
    sessionManager.enterDraft();

    const ui = {
        historyDiv: document.createElement('div'),
        inputFn: { value: text },
        settings: { connectionData: { provider } },
        resetInput: vi.fn(),
        setLoading: vi.fn(),
        updateStatus: vi.fn(),
        showAttachmentFeedback: vi.fn(),
        clearAttachmentFeedback: vi.fn(),
    };

    const imageManager = {
        getFiles: vi.fn(() => files),
        clearFile: vi.fn(),
    };

    const app = {
        pageContextActive: false,
        browserControlActive: false,
        hostIsTab: false,
        isGenerating: false,
        generatingSessionId: null,
        boundSessionId: null,
        liveArtifactsEnabled,
        getSelectedProvider: vi.fn(() => provider),
        getSelectedModel: vi.fn(() => model),
        getCurrentChatRoute: vi.fn(() => ({ provider, model })),
        getPageContextSelection: vi.fn(() => null),
        getPageContextLongWarning: vi.fn(() => ''),
        contextSettings: { mode: 'summary', recentTurns: 10 },
        applyDraftChatRouteToSession: vi.fn((session) => {
            session.route = { provider, model };
        }),
        saveCurrentTabSessionBinding: vi.fn(),
        sessionFlow: {
            refreshHistoryUI: vi.fn(),
            switchToSession: vi.fn(),
        },
    };

    const controller = new PromptController(sessionManager, ui, imageManager, app);
    return { app, controller, imageManager, sessionManager, ui };
}

describe('PromptController generation recovery', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('forceClearGenerating resets isGenerating and loading UI', () => {
        const { app, controller, ui } = createPromptHarness();
        app.isGenerating = true;
        app.generatingSessionId = 's1';
        controller.generationStartedAt = Date.now() - 60_000;
        controller.forceClearGenerating({ status: 'cleared' });
        expect(app.isGenerating).toBe(false);
        expect(app.generatingSessionId).toBeNull();
        expect(ui.setLoading).toHaveBeenCalledWith(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('cleared');
    });

    it('isGenerationLikelyStuck after silence window', () => {
        const { app, controller } = createPromptHarness();
        app.isGenerating = true;
        controller.generationStartedAt = Date.now() - 20_000;
        controller.lastGenerationActivityAt = Date.now() - 20_000;
        expect(controller.isGenerationLikelyStuck()).toBe(true);
    });

    it('isGenerationLikelyStuck is false when activity is recent even if started long ago', () => {
        const { app, controller } = createPromptHarness();
        app.isGenerating = true;
        // Browser-control runs routinely exceed 12s wall clock while still healthy.
        controller.generationStartedAt = Date.now() - 120_000;
        controller.lastGenerationActivityAt = Date.now() - 1_000;
        expect(controller.isGenerationLikelyStuck()).toBe(false);
    });

    it('markGenerationActivity re-arms the idle watchdog', () => {
        vi.useFakeTimers();
        try {
            const { app, controller } = createPromptHarness();
            app.isGenerating = true;
            app.generatingSessionId = 's1';
            app.browserControlActive = false;
            controller.generationStartedAt = Date.now();
            controller.lastGenerationActivityAt = Date.now();
            controller._armGenerationWatchdog(true);

            // Advance just under the default idle budget, then mark activity.
            vi.advanceTimersByTime(80_000);
            controller.markGenerationActivity();
            vi.advanceTimersByTime(80_000);
            // Still active within the new budget — should not time out.
            expect(app.isGenerating).toBe(true);
            expect(sendToBackground).not.toHaveBeenCalledWith(
                expect.objectContaining({ action: 'CANCEL_PROMPT' })
            );

            // Full idle budget after last activity → cancel SW + clear UI.
            vi.advanceTimersByTime(20_000);
            expect(app.isGenerating).toBe(false);
            expect(sendToBackground).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'CANCEL_PROMPT', sessionId: 's1' })
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancel clears stuck generating even without an active flag edge case', () => {
        const { app, controller, ui } = createPromptHarness();
        app.isGenerating = true;
        app.generatingSessionId = 's1';
        controller.cancel();
        expect(app.isGenerating).toBe(false);
        expect(sendToBackground).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'CANCEL_PROMPT', sessionId: 's1' })
        );
        expect(ui.setLoading).toHaveBeenCalledWith(false);
    });
});

describe('PromptController.send', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('creates and enters a persisted session when sending from draft state', async () => {
        const { app, controller, sessionManager, ui } = createPromptHarness();

        await controller.send();

        const session = sessionManager.getCurrentSession();
        expect(session).toBeTruthy();
        expect(session.title).toBe('Hello');
        expect(session.messages).toEqual([{ role: 'user', text: 'Hello' }]);
        expect(session.route).toEqual({ provider: 'official', model: 'gemini-test' });

        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            'Hello',
            'user',
            null,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(saveSessionsToStorage).toHaveBeenCalledWith([session], {
            type: 'upsertSession',
            sessionId: session.id,
        });
        // Sending must not remount via switchToSession (that path RESET_CONTEXT).
        expect(app.sessionFlow.switchToSession).not.toHaveBeenCalled();
        expect(app.sessionFlow.refreshHistoryUI).toHaveBeenCalled();
        expect(app.boundSessionId).toBe(session.id);
        expect(app.saveCurrentTabSessionBinding).toHaveBeenCalledWith(session.id);
        expect(app.isGenerating).toBe(true);
        expect(app.generatingSessionId).toBe(session.id);
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                provider: 'official',
                model: 'gemini-test',
                text: 'Hello',
                sessionId: session.id,
            })
        );
        // No RESET_CONTEXT on ordinary send when session.context is null.
        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'RESET_CONTEXT' });
    });

    it('sets background context when the session already has one, without resetting', async () => {
        const { controller, sessionManager } = createPromptHarness();
        sessionManager.createSession();
        const session = sessionManager.getCurrentSession();
        session.context = ['conversation', 'response', 'choice'];

        await controller.send();

        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'SET_CONTEXT',
            context: ['conversation', 'response', 'choice'],
            provider: 'official',
            model: 'gemini-test',
        });
        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'RESET_CONTEXT' });
    });

    it('does not create a session for an empty draft send', async () => {
        const { controller, sessionManager, ui } = createPromptHarness({ text: '   ' });

        await controller.send();

        expect(sessionManager.sessions).toEqual([]);
        expect(saveSessionsToStorage).not.toHaveBeenCalled();
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(ui.updateStatus).toHaveBeenCalledWith('enterMessageToSend');
    });

    it('renders and persists full metadata for mixed user attachments', async () => {
        const files = [
            {
                base64: 'data:image/png;base64,AAAA',
                type: 'image/png',
                name: 'diagram.png',
            },
            {
                base64: 'data:application/pdf;base64,BBBB',
                type: 'application/pdf',
                name: 'spec.pdf',
            },
        ];
        const { controller, sessionManager, ui } = createPromptHarness({
            text: 'Review these',
            files,
        });

        await controller.send();

        const session = sessionManager.getCurrentSession();
        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            'Review these',
            'user',
            files,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(session.messages[0]).toEqual({
            role: 'user',
            text: 'Review these',
            image: ['data:image/png;base64,AAAA'],
            attachments: files,
        });
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                files,
            })
        );
    });

    it('ignores images for a text-only model and continues with the text request', async () => {
        const files = [
            {
                base64: 'data:image/png;base64,AAAA',
                type: 'image/png',
                name: 'diagram.png',
            },
        ];
        const { controller, sessionManager, ui } = createPromptHarness({
            text: 'Explain this without the image',
            files,
            provider: 'deepseek',
            model: 'deepseek-chat',
        });

        await controller.send();

        const request = sendToBackground.mock.calls.at(-1)[0];
        expect(request.files).toEqual([]);
        expect(request.text).toBe('Explain this without the image');
        expect(sessionManager.getCurrentSession().messages[0]).toEqual({
            role: 'user',
            text: 'Explain this without the image',
        });
        expect(ui.showAttachmentFeedback).toHaveBeenCalledWith(
            expect.stringContaining('attachmentImagesIgnored'),
            expect.objectContaining({ kind: 'warning' })
        );
    });

    it('injects text files into the request for providers without native documents', async () => {
        const encoded = btoa('const answer = 42;');
        const files = [
            {
                base64: `data:text/javascript;base64,${encoded}`,
                type: 'text/javascript',
                name: 'answer.js',
            },
        ];
        const { controller, sessionManager, ui } = createPromptHarness({
            text: 'Review the file',
            files,
            provider: 'deepseek',
            model: 'deepseek-chat',
        });

        await controller.send();

        const request = sendToBackground.mock.calls.at(-1)[0];
        expect(request.files).toEqual([]);
        expect(request.text).toContain('[Attached text file: answer.js]');
        expect(request.text).toContain('const answer = 42;');
        expect(sessionManager.getCurrentSession().messages[0].attachments[0]).toMatchObject({
            name: 'answer.js',
            delivery: 'text',
            textContent: 'const answer = 42;',
        });
        expect(ui.showAttachmentFeedback).toHaveBeenCalledWith(
            expect.stringContaining('attachmentTextFilesInjected'),
            expect.objectContaining({ kind: 'info' })
        );
    });

    it('includes the current Gemini Web thinking level in prompt requests', () => {
        const { controller, ui } = createPromptHarness();
        ui.settings.connectionData = {
            provider: 'web',
            webThinkingLevel: 'minimal',
        };

        expect(controller.buildRequestPayload('Hello', [], 'session-1')).toEqual(
            expect.objectContaining({
                webThinkingLevel: 'minimal',
            })
        );
    });

    it('includes standalone host context in browser-control prompt requests', () => {
        const { app, controller } = createPromptHarness();
        app.browserControlActive = true;
        app.hostIsTab = true;

        expect(controller.buildRequestPayload('Open Google', [], 'session-1')).toEqual(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                enableBrowserControl: true,
                hostIsTab: true,
            })
        );
    });

    it('includes the Live Artifacts system instruction when artifact mode is active', () => {
        const { controller } = createPromptHarness({ liveArtifactsEnabled: true });

        expect(controller.buildRequestPayload('Make a comparison matrix', [], 'session-1')).toEqual(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                systemInstruction: expect.stringContaining('[Live Artifacts Inline Protocol - zh]'),
            })
        );
    });

    it('sends explicit follow-up text without reading the composer value', async () => {
        const { controller, sessionManager, ui } = createPromptHarness({
            text: 'stale composer',
        });

        await controller.sendText('请继续完善 Artifact');

        const session = sessionManager.getCurrentSession();
        expect(session.messages[0]).toEqual({
            role: 'user',
            text: '请继续完善 Artifact',
        });
        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            '请继续完善 Artifact',
            'user',
            null,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                text: '请继续完善 Artifact',
            })
        );
    });
});

describe('PromptController provider route payloads', () => {
    it('sends provider and model separately from the selected chat route', () => {
        const { app, controller } = createPromptHarness();
        app.getSelectedProvider.mockReturnValue('openrouter');
        app.getSelectedModel.mockReturnValue('anthropic/claude-sonnet');

        const payload = controller.buildRequestPayload('hello', [], 'session-1');

        expect(payload.provider).toBe('openrouter');
        expect(payload.model).toBe('anthropic/claude-sonnet');
    });

    it('allows history editing for an API route even when the global setting is web', () => {
        const { app, controller, ui } = createPromptHarness();
        ui.settings.connectionData.provider = 'web';
        app.getSelectedProvider.mockReturnValue('official');

        expect(controller.canEditHistory()).toBe(true);
    });

    it('includes the selected page-context range in prompt requests', () => {
        const { app, controller } = createPromptHarness();
        app.pageContextActive = true;
        app.getPageContextSelection.mockReturnValue({
            mode: 'recent',
            count: 10,
            roleMode: 'all',
        });

        expect(controller.buildRequestPayload('Summarize', [], 'session-1')).toEqual(
            expect.objectContaining({
                includePageContext: true,
                pageContextSelection: {
                    mode: 'recent',
                    count: 10,
                    roleMode: 'all',
                },
            })
        );
    });

    it('includes the selected conversation-memory mode in prompt requests', () => {
        const { app, controller } = createPromptHarness();
        app.contextSettings = { mode: 'recent', recentTurns: 6 };

        expect(controller.buildRequestPayload('Summarize', [], 'session-1')).toEqual(
            expect.objectContaining({
                contextMode: 'recent',
                contextRecentTurns: 6,
            })
        );
    });

    it('warns about long page context without blocking or changing the prompt text', async () => {
        const { app, controller, ui } = createPromptHarness({ text: 'Analyze this source' });
        app.getPageContextLongWarning.mockReturnValue('long source warning');

        await controller.send();

        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                text: 'Analyze this source',
            })
        );
        expect(ui.showAttachmentFeedback).toHaveBeenCalledWith(
            expect.stringContaining('long source warning'),
            expect.objectContaining({ kind: 'warning', durationMs: 0 })
        );
    });

    it('builds a preview request without creating or mutating a chat session', async () => {
        const { controller, sessionManager } = createPromptHarness({ text: 'Preview this' });

        const pending = await controller.createPromptPreviewRequest();

        expect(sessionManager.currentSessionId).toBeNull();
        expect(sessionManager.sessions).toEqual([]);
        expect(pending.payload).toEqual(
            expect.objectContaining({
                action: 'PREVIEW_PROMPT',
                text: 'Preview this',
                originalUserText: 'Preview this',
                historyOverride: [],
            })
        );
        expect(pending.fingerprint).toContain('Preview this');
    });

    it('sends the exact prepared prompt snapshot reviewed in the modal', async () => {
        const { controller } = createPromptHarness({ text: 'Send reviewed request' });
        const preparedPromptSnapshot = {
            version: 1,
            requestText: 'Send reviewed request',
            systemInstruction: 'Frozen page source',
        };

        await controller.sendFromPreview({ preparedPromptSnapshot });

        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                text: 'Send reviewed request',
                preparedPromptSnapshot,
            })
        );
    });
});
