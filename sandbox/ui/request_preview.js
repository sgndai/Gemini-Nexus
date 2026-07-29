import { t } from '../core/i18n.js';
import { copyToClipboard } from '../render/clipboard.js';
import { TemplateIcons } from './templates/icons.js';

function formatNumber(value) {
    return new Intl.NumberFormat().format(Number(value) || 0);
}

function formatWarning(warning) {
    if (warning === 'compression-pending') {
        return t('requestPreviewCompressionPending');
    }
    return String(warning || '');
}

export class RequestPreviewController {
    constructor() {
        this.overlay = null;
        this.callbacks = {};
        this.requestId = null;
        this.fingerprint = null;
        this.preview = null;
        this.preparedPromptSnapshot = null;
        this.localFeedback = '';
        this.stale = false;
        this.activeTab = 'readable';
        this.boundDocumentMutation = (event) => {
            if (!this.isOpen()) return;
            if (event.target?.closest?.('.request-preview-overlay')) return;
            this.markStale();
        };
        document.addEventListener('input', this.boundDocumentMutation, true);
        document.addEventListener('change', this.boundDocumentMutation, true);
        document.addEventListener('gemini-request-preview-invalidated', () => this.markStale());
    }

    setCallbacks(callbacks = {}) {
        this.callbacks = callbacks;
    }

    isOpen() {
        return Boolean(this.overlay?.isConnected && !this.overlay.hidden);
    }

    ensureOverlay() {
        if (this.overlay?.isConnected) return this.overlay;
        const overlay = document.createElement('div');
        overlay.className = 'request-preview-overlay';
        overlay.hidden = true;
        overlay.innerHTML = `
            <section class="request-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="request-preview-title">
                <header class="request-preview-header">
                    <div>
                        <h2 id="request-preview-title"></h2>
                        <p class="request-preview-subtitle"></p>
                    </div>
                    <button type="button" class="request-preview-close" aria-label=""></button>
                </header>
                <div class="request-preview-summary" role="status" aria-live="polite"></div>
                <div class="request-preview-stale" role="alert" hidden></div>
                <div class="request-preview-tabs" role="tablist">
                    <button type="button" role="tab" data-preview-tab="readable" aria-selected="true"></button>
                    <button type="button" role="tab" data-preview-tab="raw" aria-selected="false"></button>
                </div>
                <div class="request-preview-body">
                    <pre class="request-preview-content" tabindex="0"></pre>
                </div>
                <footer class="request-preview-actions">
                    <span class="request-preview-feedback" role="status" aria-live="polite"></span>
                    <button type="button" class="request-preview-refresh"></button>
                    <button type="button" class="request-preview-copy"></button>
                    <button type="button" class="request-preview-send"></button>
                </footer>
            </section>`;
        document.body.appendChild(overlay);
        this.overlay = overlay;

        overlay.querySelector('#request-preview-title').textContent = t('requestPreviewTitle');
        overlay.querySelector('.request-preview-subtitle').textContent =
            t('requestPreviewSubtitle');
        const closeButton = overlay.querySelector('.request-preview-close');
        closeButton.innerHTML = TemplateIcons.CLOSE;
        closeButton.setAttribute('aria-label', t('requestPreviewClose'));
        overlay.querySelector('[data-preview-tab="readable"]').textContent = t(
            'requestPreviewReadableTab'
        );
        overlay.querySelector('[data-preview-tab="raw"]').textContent = t('requestPreviewRawTab');
        overlay.querySelector('.request-preview-refresh').textContent = t('requestPreviewRefresh');
        overlay.querySelector('.request-preview-copy').textContent = t('requestPreviewCopy');
        overlay.querySelector('.request-preview-send').textContent = t('requestPreviewSend');
        overlay.querySelector('.request-preview-stale').textContent = t('requestPreviewStale');

        closeButton.addEventListener('click', () => this.close());
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) this.close();
        });
        overlay.querySelectorAll('[data-preview-tab]').forEach((button) => {
            button.addEventListener('click', () => this.setActiveTab(button.dataset.previewTab));
        });
        overlay
            .querySelector('.request-preview-refresh')
            .addEventListener('click', () => this.refresh());
        overlay
            .querySelector('.request-preview-copy')
            .addEventListener('click', () => this.copyCurrent());
        overlay
            .querySelector('.request-preview-send')
            .addEventListener('click', () => this.sendCurrent());
        overlay.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            this.close();
        });
        return overlay;
    }

    async open() {
        const overlay = this.ensureOverlay();
        overlay.hidden = false;
        this.setLoading(true);
        this.clearStale();
        overlay.querySelector('.request-preview-close')?.focus();
        await this.refresh();
    }

    close() {
        if (!this.overlay) return;
        this.overlay.hidden = true;
    }

    setLoading(loading, message = '') {
        const overlay = this.ensureOverlay();
        overlay.classList.toggle('is-loading', loading);
        overlay.querySelector('.request-preview-content').textContent = loading
            ? message || t('requestPreviewLoading')
            : '';
        overlay.querySelector('.request-preview-send').disabled = loading;
        overlay.querySelector('.request-preview-copy').disabled = loading;
        overlay.querySelector('.request-preview-refresh').disabled = loading;
        overlay.querySelector('.request-preview-summary').textContent = '';
        overlay.querySelector('.request-preview-feedback').textContent = '';
    }

    async refresh() {
        this.setLoading(true);
        this.clearStale();
        try {
            const pending = await this.callbacks.onRequest?.();
            if (!pending?.requestId) throw new Error(t('requestPreviewFailed'));
            this.requestId = pending.requestId;
            this.fingerprint = pending.fingerprint || null;
            this.preview = null;
            this.preparedPromptSnapshot = null;
            this.localFeedback = pending.feedbackMessage || '';
        } catch (error) {
            this.setLoading(false);
            this.showError(error?.message || String(error));
        }
    }

    handleResult(payload = {}) {
        if (!this.isOpen()) return;
        if (this.requestId && payload.requestId && payload.requestId !== this.requestId) return;
        this.setLoading(false);
        if (payload.status !== 'success' || !payload.preview) {
            this.showError(payload.error || t('requestPreviewFailed'));
            return;
        }
        this.preview = payload.preview;
        this.preparedPromptSnapshot = payload.preparedPromptSnapshot || null;
        this.renderPreview();
    }

    renderPreview() {
        if (!this.preview || !this.overlay) return;
        const counts = this.preview.counts || {};
        const summary = [
            `${this.preview.provider || ''} · ${this.preview.model || ''}`,
            t('requestPreviewCountText').replace('{count}', formatNumber(counts.textCharacters)),
            t('requestPreviewCountTokens').replace('{count}', formatNumber(counts.estimatedTokens)),
            t('requestPreviewCountHistory').replace(
                '{count}',
                formatNumber(counts.historyMessages)
            ),
            t('requestPreviewCountAttachments').replace(
                '{count}',
                formatNumber(counts.attachments)
            ),
        ];
        if (counts.pageContextCharacters > 0) {
            summary.push(
                t('requestPreviewCountPageContext').replace(
                    '{count}',
                    formatNumber(counts.pageContextCharacters)
                )
            );
        }
        this.overlay.querySelector('.request-preview-summary').textContent = summary.join(' · ');
        const warnings = Array.isArray(this.preview.warnings) ? this.preview.warnings : [];
        this.overlay.querySelector('.request-preview-feedback').textContent = [
            this.localFeedback,
            ...warnings.map(formatWarning),
        ]
            .filter(Boolean)
            .join(' ');
        this.overlay.querySelector('.request-preview-send').disabled = false;
        this.overlay.querySelector('.request-preview-copy').disabled = false;
        this.overlay.querySelector('.request-preview-refresh').disabled = false;
        this.renderActiveTab();
        if (this.stale) this.markStale();
    }

    setActiveTab(tab) {
        this.activeTab = tab === 'raw' ? 'raw' : 'readable';
        this.overlay?.querySelectorAll('[data-preview-tab]').forEach((button) => {
            button.setAttribute(
                'aria-selected',
                button.dataset.previewTab === this.activeTab ? 'true' : 'false'
            );
        });
        this.renderActiveTab();
    }

    renderActiveTab() {
        if (!this.overlay || !this.preview) return;
        const content = this.activeTab === 'raw' ? this.preview.rawJson : this.preview.readableText;
        this.overlay.querySelector('.request-preview-content').textContent = content || '';
    }

    markStale() {
        if (!this.isOpen()) return;
        this.stale = true;
        if (!this.preview) return;
        const stale = this.overlay.querySelector('.request-preview-stale');
        stale.hidden = false;
        this.overlay.querySelector('.request-preview-send').disabled = true;
    }

    clearStale() {
        this.stale = false;
        const stale = this.overlay?.querySelector('.request-preview-stale');
        if (stale) stale.hidden = true;
    }

    showError(message) {
        if (!this.overlay) return;
        this.overlay.querySelector('.request-preview-content').textContent = message;
        this.overlay.querySelector('.request-preview-summary').textContent =
            t('requestPreviewError');
        this.overlay.querySelector('.request-preview-send').disabled = true;
        this.overlay.querySelector('.request-preview-copy').disabled = true;
        this.overlay.querySelector('.request-preview-refresh').disabled = false;
    }

    async copyCurrent() {
        if (!this.preview) return;
        const text = this.activeTab === 'raw' ? this.preview.rawJson : this.preview.readableText;
        const feedback = this.overlay?.querySelector('.request-preview-feedback');
        try {
            await copyToClipboard(text || '');
            if (feedback) feedback.textContent = t('requestPreviewCopied');
        } catch {
            if (feedback) feedback.textContent = t('requestPreviewCopyFailed');
        }
    }

    async sendCurrent() {
        if (!this.preview) return;
        const currentFingerprint = this.callbacks.getFingerprint?.();
        if (this.fingerprint && currentFingerprint && currentFingerprint !== this.fingerprint) {
            this.markStale();
            return;
        }
        this.close();
        await this.callbacks.onSend?.({
            preparedPromptSnapshot: this.preparedPromptSnapshot,
        });
    }
}
