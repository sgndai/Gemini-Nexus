import { createLiveArtifactPreview } from './artifacts.js';
import { t } from '../core/i18n.js';
import {
    getRuntimeCodeBlockPreferences,
    normalizeCodeBlockPreferences,
} from '../../shared/settings/code_blocks.js';

const HTML_LANGUAGES = new Set(['html', 'htm']);

function getCodeBlockWrappers(root) {
    if (!root || typeof document === 'undefined') return [];
    if (root.matches?.('.code-block-wrapper')) return [root];
    return Array.from(root.querySelectorAll?.('.code-block-wrapper') || []);
}

function getCodeLanguage(wrapper) {
    return String(wrapper?.dataset?.codeLang || '')
        .trim()
        .toLowerCase();
}

function isHtmlCodeBlock(wrapper) {
    return HTML_LANGUAGES.has(getCodeLanguage(wrapper));
}

function getCodeText(wrapper) {
    return wrapper?.querySelector('pre code')?.textContent || '';
}

function disposeHtmlPreview(wrapper) {
    const host = wrapper?.querySelector('.code-block-html-preview');
    if (!host) return;

    const preview = host.querySelector('.live-artifact-preview');
    preview?.__liveArtifactCleanup?.();
    host.remove();
}

function syncViewButton(wrapper, view) {
    const button = wrapper?.querySelector('.code-view-toggle-btn');
    if (!button) return;

    const rendered = view === 'render';
    const label = rendered ? t('showCodeSource') : t('renderCodeBlock');
    button.dataset.codeView = rendered ? 'render' : 'source';
    button.setAttribute('aria-pressed', rendered ? 'true' : 'false');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = label;
}

function syncWrapButton(wrapper, enabled) {
    const button = wrapper?.querySelector('.code-wrap-toggle-btn');
    if (!button) return;

    const label = enabled ? t('disableCodeWrap') : t('enableCodeWrap');
    button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = label;
}

export function setCodeBlockWrap(wrapper, enabled) {
    if (!wrapper) return;
    wrapper.classList.toggle('code-wrap-enabled', enabled === true);
    syncWrapButton(wrapper, enabled === true);
}

export function setHtmlCodeBlockView(wrapper, view) {
    if (!wrapper || !isHtmlCodeBlock(wrapper)) return;

    const normalizedView = view === 'render' ? 'render' : 'source';
    const pre = wrapper.querySelector('pre');
    if (!pre) return;

    disposeHtmlPreview(wrapper);
    wrapper.classList.toggle('code-view-rendered', normalizedView === 'render');
    pre.hidden = normalizedView === 'render';

    if (normalizedView === 'render') {
        const host = document.createElement('div');
        host.className = 'code-block-html-preview';
        const preview = createLiveArtifactPreview('html', getCodeText(wrapper), {
            enableFollowUp: false,
        });
        preview.dataset.liveArtifactEnhanced = 'true';
        host.appendChild(preview);
        wrapper.appendChild(host);
    }

    syncViewButton(wrapper, normalizedView);
}

export function applyCodeBlockPreferences(
    root,
    value = getRuntimeCodeBlockPreferences(),
    options = {}
) {
    const preferences = normalizeCodeBlockPreferences(value);
    const htmlView = options.allowHtmlPreview === false ? 'source' : preferences.htmlView;
    getCodeBlockWrappers(root).forEach((wrapper) => {
        setCodeBlockWrap(wrapper, preferences.wrapEnabled);
        if (isHtmlCodeBlock(wrapper)) {
            setHtmlCodeBlockView(wrapper, htmlView);
        }
    });
}

export function getCodeBlockControlKind(target) {
    if (target?.closest?.('.code-view-toggle-btn')) return 'view';
    if (target?.closest?.('.code-wrap-toggle-btn')) return 'wrap';
    return null;
}
