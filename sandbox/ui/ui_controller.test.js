// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { UIController } from './ui_controller.js';

describe('UIController browser control visibility', () => {
    it('keeps the legacy switcher hidden with the hidden attribute', () => {
        const tabSwitcherBtn = document.createElement('button');
        const tabSelector = { setControlVisible: vi.fn() };
        const controller = Object.create(UIController.prototype);
        controller.tabSwitcherBtn = tabSwitcherBtn;
        controller.tabSelector = tabSelector;

        controller.setBrowserControlVisible(true);

        expect(tabSelector.setControlVisible).toHaveBeenCalledWith(true);
        expect(tabSwitcherBtn.hidden).toBe(true);
        expect(tabSwitcherBtn.style.display).toBe('');
    });
});

describe('UIController host context', () => {
    it('marks tab-hosted sidepanel pages so tab-only controls can be hidden', () => {
        const controller = Object.create(UIController.prototype);

        controller.setHostContext({ isTab: true });
        expect(document.body.classList.contains('host-tab')).toBe(true);

        controller.setHostContext({ isTab: false });
        expect(document.body.classList.contains('host-tab')).toBe(false);
    });

    it('marks whether the chat has a real webpage context', () => {
        const controller = Object.create(UIController.prototype);
        document.body.innerHTML =
            '<button id="page-context-btn" class="active" aria-pressed="true" title="Toggle"></button>';
        const btn = document.getElementById('page-context-btn');

        controller.setPageContextAvailable(true);
        expect(document.body.classList.contains('has-page-context')).toBe(true);
        expect(btn.disabled).toBe(false);

        controller.setPageContextAvailable(false);
        expect(document.body.classList.contains('has-page-context')).toBe(false);
        expect(btn.disabled).toBe(true);
        expect(btn.dataset.i18nTitle).toBe('pageContextUnavailableTooltip');
        expect(btn.classList.contains('active')).toBe(false);
        expect(btn.getAttribute('aria-pressed')).toBe('false');
    });
});

describe('UIController cross-provider model routes', () => {
    it('stores provider and model separately on native options and restores the session route', () => {
        const controller = Object.create(UIController.prototype);
        controller.modelSelect = document.createElement('select');
        controller.resizeModelSelect = vi.fn();
        controller.updateWebThinkingToggle = vi.fn();

        const selected = controller.updateModelList(
            {
                provider: 'web',
                selectedModel: 'fbb127bbb056c959',
                officialModel: 'gemini-official-a',
                apiKey: 'key',
                openaiBaseUrl: '',
                dedicatedApiProviders: {},
            },
            { provider: 'official', model: 'gemini-official-a' }
        );

        const option = controller.modelSelect.selectedOptions[0];
        expect(selected).toEqual({ provider: 'official', model: 'gemini-official-a' });
        expect(option.value).toBe('gemini-official-a');
        expect(option.dataset.provider).toBe('official');
        expect(option.dataset.model).toBe('gemini-official-a');
        expect(controller.updateWebThinkingToggle).toHaveBeenCalledWith(expect.any(Object), {
            provider: 'official',
            model: 'gemini-official-a',
        });
    });

    it('removes deleted models and immediately falls back within the same provider', () => {
        const controller = Object.create(UIController.prototype);
        controller.modelSelect = document.createElement('select');
        controller.resizeModelSelect = vi.fn();
        controller.updateWebThinkingToggle = vi.fn();

        const selected = controller.updateModelList(
            {
                provider: 'web',
                selectedModel: 'fbb127bbb056c959',
                apiKey: '',
                openaiBaseUrl: 'https://example.test/v1',
                openaiModel: 'remaining-model',
                openaiSelectedModel: 'remaining-model',
                dedicatedApiProviders: {},
            },
            { provider: 'openai', model: 'deleted-model' }
        );

        expect(selected).toEqual({ provider: 'openai', model: 'remaining-model' });
        expect(
            [...controller.modelSelect.options].some(
                (option) => option.dataset.model === 'deleted-model'
            )
        ).toBe(false);
        expect(controller.modelSelect.selectedOptions[0].dataset.model).toBe('remaining-model');
    });
});
