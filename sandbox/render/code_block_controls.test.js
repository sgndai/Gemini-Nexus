// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { applyCodeBlockPreferences } from './code_block_controls.js';
import { setLanguagePreference } from '../core/i18n.js';

function createCodeBlock(language, code) {
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block-wrapper';
    wrapper.dataset.codeLang = language;
    wrapper.innerHTML = `
        <div class="code-header">
            <span class="code-lang">${language}</span>
            <div class="code-header-actions">
                ${language === 'html' ? '<button class="code-view-toggle-btn"></button>' : ''}
                <button class="code-wrap-toggle-btn"></button>
                <button class="copy-code-btn"></button>
            </div>
        </div>
        <pre><code></code></pre>
    `;
    wrapper.querySelector('code').textContent = code;
    return wrapper;
}

describe('code block controls', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        setLanguagePreference('en');
    });

    it('renders regular HTML in a sandboxed preview without enabling follow-up actions', () => {
        const wrapper = createCodeBlock(
            'html',
            '<button data-amc-followup="Continue">Continue</button>'
        );
        document.body.appendChild(wrapper);

        applyCodeBlockPreferences(wrapper, { htmlView: 'render', wrapEnabled: false });

        expect(wrapper.querySelector('pre').hidden).toBe(true);
        expect(wrapper.querySelector('iframe.live-artifact-frame')).not.toBeNull();
        expect(wrapper.querySelector('.code-view-toggle-btn').textContent).toBe('Source');
    });

    it('switches source wrapping with a class and keeps the original code text intact', () => {
        const wrapper = createCodeBlock('plaintext', 'a very long line');
        document.body.appendChild(wrapper);

        applyCodeBlockPreferences(wrapper, { htmlView: 'source', wrapEnabled: true });

        expect(wrapper.classList.contains('code-wrap-enabled')).toBe(true);
        expect(wrapper.querySelector('.code-wrap-toggle-btn').textContent).toBe('No wrap');
        expect(wrapper.querySelector('code').textContent).toBe('a very long line');
    });
});
