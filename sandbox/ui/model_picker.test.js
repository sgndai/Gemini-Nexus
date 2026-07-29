// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abbreviateModelName, initModelPicker, syncModelPicker } from './model_picker.js';

function installPickerDom() {
    document.body.innerHTML = `
        <div class="model-select-wrapper">
            <select id="model-select" class="model-native-select">
                <option value="gemini-3-flash-preview" data-provider="web" data-model="gemini-3-flash-preview" data-provider-label="Gemini Web" data-model-label="Gemini 3 Flash Preview">Gemini 3 Flash Preview</option>
                <option value="gemini-3-pro-latest" data-provider="web" data-model="gemini-3-pro-latest" data-provider-label="Gemini Web" data-model-label="Gemini 3 Pro Latest">Gemini 3 Pro Latest</option>
                <option value="gpt-5" data-provider="openai_official" data-model="gpt-5" data-provider-label="OpenAI Official" data-model-label="GPT-5">GPT-5</option>
            </select>
            <button id="model-picker-trigger" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="model-picker-menu">
                <span class="model-picker-current">
                    <span class="model-picker-current-model"></span>
                    <span class="model-picker-current-provider"></span>
                </span>
            </button>
            <button id="web-thinking-toggle" type="button"></button>
            <div id="model-picker-menu" data-view="providers" hidden>
                <section class="model-picker-provider-pane">
                    <div id="model-picker-provider-list" role="listbox"></div>
                </section>
                <section class="model-picker-model-pane">
                    <button id="model-picker-back" type="button"></button>
                    <div id="model-picker-provider-title"></div>
                    <div id="model-picker-listbox" role="listbox"></div>
                </section>
            </div>
        </div>
    `;
}

describe('model picker', () => {
    beforeEach(() => {
        installPickerDom();
        Object.defineProperty(window, 'innerWidth', { value: 480, configurable: true });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('abbreviates legacy model names when requested directly', () => {
        expect(abbreviateModelName('Gemini 3 Flash Preview')).toBe('3 Flash');
        expect(abbreviateModelName('Gemini 3 Pro Latest')).toBe('3 Pro');
    });

    it('shows model first and provider second in the trigger', () => {
        const select = document.getElementById('model-select');

        initModelPicker(select);

        expect(document.querySelector('.model-picker-current-model').textContent).toBe(
            'Gemini 3 Flash Preview'
        );
        expect(document.querySelector('.model-picker-current-provider').textContent).toBe(
            'Gemini Web'
        );
    });

    it('opens with provider rows and then displays only that provider models', () => {
        const select = document.getElementById('model-select');
        initModelPicker(select);

        document.getElementById('model-picker-trigger').click();

        const providers = [...document.querySelectorAll('.model-picker-provider-option')];
        expect(providers).toHaveLength(2);
        expect(providers[0].textContent).toContain('Gemini Web');
        expect(providers[1].textContent).toContain('OpenAI Official');
        expect(document.getElementById('model-picker-menu').dataset.view).toBe('providers');

        providers[1].click();

        expect(document.getElementById('model-picker-menu').hidden).toBe(false);
        expect(document.getElementById('model-picker-menu').dataset.view).toBe('models');
        expect(document.getElementById('model-picker-provider-title').textContent).toBe(
            'OpenAI Official'
        );
        const models = [...document.querySelectorAll('.model-picker-option')];
        expect(models).toHaveLength(1);
        expect(models[0].querySelector('.model-picker-option-name').textContent).toBe('GPT-5');
    });

    it('shows both provider and model panes on a wide viewport even without the history sidebar', () => {
        Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true });
        document.body.classList.remove('layout-wide');
        const select = document.getElementById('model-select');

        initModelPicker(select);
        document.getElementById('model-picker-trigger').click();

        const menu = document.getElementById('model-picker-menu');
        expect(menu.classList.contains('is-wide')).toBe(true);
        expect(document.querySelectorAll('.model-picker-provider-option')).toHaveLength(2);
        expect(document.querySelectorAll('.model-picker-option')).toHaveLength(2);

        document.querySelectorAll('.model-picker-provider-option')[1].click();

        expect(document.getElementById('model-picker-menu').hidden).toBe(false);
        expect(document.getElementById('model-picker-provider-title').textContent).toBe(
            'OpenAI Official'
        );
        expect(document.querySelectorAll('.model-picker-option')).toHaveLength(1);
        expect(document.querySelector('.model-picker-option-name').textContent).toBe('GPT-5');
    });

    it('selects a model through the second-level list and dispatches native change', () => {
        const select = document.getElementById('model-select');
        const onChange = vi.fn();
        select.addEventListener('change', onChange);

        initModelPicker(select);
        document.getElementById('model-picker-trigger').click();
        document.querySelectorAll('.model-picker-provider-option')[1].click();
        document.querySelector('.model-picker-option').click();

        expect(select.value).toBe('gpt-5');
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(document.getElementById('model-picker-menu').hidden).toBe(true);
        expect(document.querySelector('.model-picker-current-model').textContent).toBe('GPT-5');
        expect(document.querySelector('.model-picker-current-provider').textContent).toBe(
            'OpenAI Official'
        );
    });

    it('supports provider and model keyboard navigation', () => {
        const select = document.getElementById('model-select');
        initModelPicker(select);
        const wrapper = document.querySelector('.model-select-wrapper');

        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.getElementById('model-picker-menu').hidden).toBe(false);

        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(document.getElementById('model-picker-provider-title').textContent).toBe(
            'OpenAI Official'
        );

        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(select.value).toBe('gpt-5');
    });

    it('returns to providers with Escape on a narrow layout before closing', () => {
        const select = document.getElementById('model-select');
        initModelPicker(select);
        const wrapper = document.querySelector('.model-select-wrapper');

        document.getElementById('model-picker-trigger').click();
        document.querySelectorAll('.model-picker-provider-option')[1].click();
        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

        expect(document.getElementById('model-picker-menu').hidden).toBe(false);
        expect(document.getElementById('model-picker-menu').dataset.view).toBe('providers');

        wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(document.getElementById('model-picker-menu').hidden).toBe(true);
    });

    it('does not steal keyboard activation from the adjacent thinking toggle', () => {
        const select = document.getElementById('model-select');
        initModelPicker(select);
        const toggle = document.getElementById('web-thinking-toggle');

        toggle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

        expect(document.getElementById('model-picker-menu').hidden).toBe(true);
    });

    it('resyncs immediately when native options are replaced', () => {
        const select = document.getElementById('model-select');
        initModelPicker(select);
        select.innerHTML =
            '<option value="gpt-5" data-provider="openai_official" data-model="gpt-5" data-provider-label="OpenAI Official" data-model-label="GPT-5">GPT-5</option>';
        select.value = 'gpt-5';

        syncModelPicker(select);

        expect(document.querySelector('.model-picker-current-model').textContent).toBe('GPT-5');
        expect(document.querySelector('.model-picker-current-provider').textContent).toBe(
            'OpenAI Official'
        );
        expect(document.querySelectorAll('.model-picker-provider-option')).toHaveLength(1);
        expect(document.querySelectorAll('.model-picker-option')).toHaveLength(1);
    });
});
