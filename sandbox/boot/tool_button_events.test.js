// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bindToolButtonEvents } from './tool_button_events.js';

const mocks = vi.hoisted(() => ({
    sendToBackground: vi.fn(),
    closeAfterAction: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({ sendToBackground: mocks.sendToBackground }));
vi.mock('../core/i18n.js', () => ({ t: (key) => key }));
vi.mock('../ui/composer_tools.js', () => ({
    bindComposerTools: vi.fn(() => ({ closeAfterAction: mocks.closeAfterAction })),
}));

describe('tool button events', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML =
            '<button id="request-preview-btn"></button><button id="page-context-btn"></button>';
    });

    it('opens request preview and delegates menu closure', () => {
        const app = { openPromptPreview: vi.fn() };
        bindToolButtonEvents(app, {});
        document.getElementById('request-preview-btn').click();
        expect(app.openPromptPreview).toHaveBeenCalledTimes(1);
        expect(mocks.closeAfterAction).toHaveBeenCalledWith();
    });

    it('reopens diagnostics from the active page button', () => {
        const app = { pageContextActive: true, togglePageContext: vi.fn() };
        const ui = { openPageContextDiagnostics: vi.fn(() => true), inputFn: { focus: vi.fn() } };
        bindToolButtonEvents(app, ui);
        document.getElementById('page-context-btn').click();
        expect(ui.openPageContextDiagnostics).toHaveBeenCalledTimes(1);
        expect(app.togglePageContext).not.toHaveBeenCalled();
    });
});
