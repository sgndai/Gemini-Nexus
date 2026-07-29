import { t } from '../core/i18n.js';
import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    CONTEXT_RECENT_TURNS_LIMITS,
} from '../../shared/config/constants.js';
import { PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS } from '../../shared/settings/page_context.js';
import { copyToClipboard } from '../render/clipboard.js';
import {
    applyCodeBlockPreferences,
    getCodeBlockControlKind,
} from '../render/code_block_controls.js';
import { saveCodeBlockPreferencesToStorage } from '../../shared/messaging/index.js';
import {
    getRuntimeCodeBlockPreferences,
    setRuntimeCodeBlockPreferences,
} from '../../shared/settings/code_blocks.js';
import { TemplateIcons } from './templates/icons.js';
import '../../shared/ui/copy_feedback.js';

const BOTTOM_FOLLOW_THRESHOLD_PX = 120;
const BOTTOM_RESUME_THRESHOLD_PX = 2;
const UPWARD_SCROLL_EPSILON_PX = 0.5;

export class ChatController {
    constructor(elements) {
        this.historyDiv = elements.historyDiv;
        this.statusDiv = elements.statusDiv;
        this.inputFn = elements.inputFn;
        this.sendBtn = elements.sendBtn;
        this.pageContextBtn = document.getElementById('page-context-btn');
        this.liveArtifactsBtn = document.getElementById('live-artifacts-btn');
        this.imagePreview = elements.imagePreview || document.getElementById('image-preview');
        this.attachmentFeedback = document.getElementById('attachment-feedback');
        this.footerEl = document.querySelector('.footer');
        this.shouldFollowBottom = true;
        this.userPausedBottomFollowing = false;
        this.lastHistoryScrollTop = this.historyDiv?.scrollTop || 0;
        this.scrollFrame = null;
        this.lastTouchY = null;
        this.resizeObserver = null;
        this.footerResizeObserver = null;
        this.observedResizeElements = new WeakSet();
        this.hasAttachments = false;
        this.additionalSendableCheck = null;
        this.codeBlockPreferences = getRuntimeCodeBlockPreferences();
        this.persistentStatusText = '';
        this.pageContextDiagnostics = null;
        this.statusDiv?.classList.remove('page-context-status-warning');
        this.statusIsThinking = false;
        this.diagnosticsDialog = null;
        this.diagnosticsReturnFocus = null;
        this.pageContextSelectionCallbacks = null;

        this.initListeners();
        this.initFooterOffsetSync();
        this.syncSendEnabled();
    }

    initListeners() {
        if (this.inputFn) {
            this.inputFn.addEventListener('input', () => {
                this.inputFn.style.height = 'auto';
                this.inputFn.style.height = this.inputFn.scrollHeight + 'px';
                this.updateFooterOffset();
                this.syncSendEnabled();
            });
        }

        if (this.statusDiv) {
            this.statusDiv.addEventListener('click', () => this.openPageContextDiagnostics());
            this.statusDiv.addEventListener('keydown', (keyEvent) => {
                if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return;
                if (!this.pageContextDiagnostics) return;
                keyEvent.preventDefault();
                this.openPageContextDiagnostics();
            });
        }

        if (this.historyDiv) {
            this.historyDiv.addEventListener('click', async (clickEvent) => {
                const link = clickEvent.target.closest('a[href]');
                if (link) {
                    const href = link.getAttribute('href');
                    if (href && /^https?:\/\//i.test(href)) {
                        clickEvent.preventDefault();
                        clickEvent.stopPropagation();
                        window.parent.postMessage(
                            {
                                action: 'OPEN_EXTERNAL_URL',
                                payload: { url: href },
                            },
                            '*'
                        );
                        return;
                    }
                }

                const codeBlockControlKind = getCodeBlockControlKind(clickEvent.target);
                if (codeBlockControlKind) {
                    clickEvent.preventDefault();
                    clickEvent.stopPropagation();

                    const nextPreferences = { ...this.codeBlockPreferences };
                    if (codeBlockControlKind === 'view') {
                        nextPreferences.htmlView =
                            this.codeBlockPreferences.htmlView === 'render' ? 'source' : 'render';
                    } else {
                        nextPreferences.wrapEnabled = !this.codeBlockPreferences.wrapEnabled;
                    }

                    this.setCodeBlockPreferences(nextPreferences);
                    saveCodeBlockPreferencesToStorage(this.codeBlockPreferences);
                    return;
                }

                const copyCodeButton = clickEvent.target.closest('.copy-code-btn');
                if (!copyCodeButton) return;

                const codeBlockWrapper = copyCodeButton.closest('.code-block-wrapper');
                const codeElement = codeBlockWrapper?.querySelector('code');
                if (!codeElement) return;

                try {
                    await copyToClipboard(codeElement.textContent);

                    globalThis.GeminiCopyFeedback.showCopied(copyCodeButton, t('copied'));
                } catch (error) {
                    console.error('Failed to copy code', error);
                }
            });
        }

        if (this.historyDiv) {
            this.historyDiv.addEventListener('scroll', () => this.handleHistoryScroll(), {
                passive: true,
            });
            this.historyDiv.addEventListener(
                'wheel',
                (event) => {
                    if (event.deltaY < 0) this.pauseBottomFollowingFromUser();
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchstart',
                (event) => {
                    this.lastTouchY = event.touches[0]?.clientY ?? null;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchmove',
                (event) => {
                    const currentY = event.touches[0]?.clientY ?? null;
                    if (
                        currentY !== null &&
                        this.lastTouchY !== null &&
                        currentY > this.lastTouchY
                    ) {
                        this.pauseBottomFollowingFromUser();
                    }
                    this.lastTouchY = currentY;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchend',
                () => {
                    this.lastTouchY = null;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener('keydown', (event) => {
                if (
                    event.key === 'ArrowUp' ||
                    event.key === 'PageUp' ||
                    event.key === 'Home' ||
                    (event.key === ' ' && event.shiftKey)
                ) {
                    this.pauseBottomFollowingFromUser();
                }
            });
            this.initScrollObservers();
        }
    }

    initFooterOffsetSync() {
        this.updateFooterOffset();

        if (!this.footerEl || typeof ResizeObserver === 'undefined') return;

        this.footerResizeObserver = new ResizeObserver(() => this.updateFooterOffset());
        this.footerResizeObserver.observe(this.footerEl);
    }

    updateFooterOffset() {
        if (!this.footerEl) return;

        const rect = this.footerEl.getBoundingClientRect();
        const height = Math.ceil(rect.height || 0);
        if (height > 0) {
            document.documentElement.style.setProperty('--footer-height', `${height}px`);
        }
    }

    setCodeBlockPreferences(value = {}) {
        const previous = this.codeBlockPreferences;
        const next = setRuntimeCodeBlockPreferences(value);
        this.codeBlockPreferences = next;

        if (previous?.htmlView === next.htmlView && previous?.wrapEnabled === next.wrapEnabled) {
            return;
        }

        applyCodeBlockPreferences(this.historyDiv, this.codeBlockPreferences);
    }

    updateStatus(text) {
        if (!this.statusDiv) return;

        const explicitText = String(text || '');
        const shouldShowPersistent = !explicitText && !this.statusIsThinking;
        const displayText = shouldShowPersistent ? this.persistentStatusText : explicitText;
        const hasDiagnostics = shouldShowPersistent && Boolean(this.pageContextDiagnostics);

        this.statusDiv.textContent = displayText;
        this.statusDiv.classList.toggle('page-context-status', hasDiagnostics);
        this.statusDiv.tabIndex = hasDiagnostics ? 0 : -1;
        this.statusDiv.setAttribute('role', hasDiagnostics ? 'button' : 'status');
        this.statusDiv.setAttribute('aria-live', hasDiagnostics ? 'off' : 'polite');
        this.statusDiv.setAttribute('aria-haspopup', hasDiagnostics ? 'dialog' : 'false');
        this.statusDiv.title = hasDiagnostics ? t('pageContextDiagnosticsHint') : '';
    }

    showAttachmentFeedback(text, { kind = 'warning', durationMs = 10000 } = {}) {
        if (!this.attachmentFeedback) return;
        if (this.attachmentFeedbackTimer) {
            clearTimeout(this.attachmentFeedbackTimer);
            this.attachmentFeedbackTimer = null;
        }

        const message = String(text || '').trim();
        if (!message) {
            this.clearAttachmentFeedback();
            return;
        }

        this.attachmentFeedback.textContent = message;
        this.attachmentFeedback.dataset.kind = kind;
        this.attachmentFeedback.hidden = false;
        this.updateFooterOffset();

        if (durationMs > 0) {
            this.attachmentFeedbackTimer = setTimeout(() => {
                this.attachmentFeedbackTimer = null;
                this.clearAttachmentFeedback();
            }, durationMs);
        }
    }

    clearAttachmentFeedback() {
        if (!this.attachmentFeedback) return;
        if (this.attachmentFeedbackTimer) {
            clearTimeout(this.attachmentFeedbackTimer);
            this.attachmentFeedbackTimer = null;
        }
        this.attachmentFeedback.textContent = '';
        this.attachmentFeedback.hidden = true;
        delete this.attachmentFeedback.dataset.kind;
        this.updateFooterOffset();
    }

    setPageContextStatus(text, diagnostics = null) {
        const previousDiagnostics = this.pageContextDiagnostics;
        this.persistentStatusText = String(text || '');
        this.pageContextDiagnostics =
            diagnostics && typeof diagnostics === 'object' ? diagnostics : null;
        this.statusDiv?.classList.toggle(
            'page-context-status-warning',
            this.pageContextDiagnostics?.sourceBudget?.isLong === true
        );
        if (!this.statusIsThinking) this.updateStatus('');
        if (this.diagnosticsDialog && !this.diagnosticsDialog.hidden) {
            const sourceSelectionChanged =
                previousDiagnostics?.adapter !== this.pageContextDiagnostics?.adapter ||
                previousDiagnostics?.sourceSelection !==
                    this.pageContextDiagnostics?.sourceSelection;
            this.renderPageContextDiagnostics(this.diagnosticsDialog, {
                refreshSourceSelection: sourceSelectionChanged,
            });
        }
    }

    clearPageContextStatus() {
        this.persistentStatusText = '';
        this.pageContextDiagnostics = null;
        this.closePageContextDiagnostics();
        if (!this.statusIsThinking) this.updateStatus('');
    }

    setPageContextSelectionCallbacks(callbacks = {}) {
        this.pageContextSelectionCallbacks = {
            onApply: typeof callbacks.onApply === 'function' ? callbacks.onApply : null,
            onRefresh: typeof callbacks.onRefresh === 'function' ? callbacks.onRefresh : null,
            onMemoryApply:
                typeof callbacks.onMemoryApply === 'function' ? callbacks.onMemoryApply : null,
            onDisable: typeof callbacks.onDisable === 'function' ? callbacks.onDisable : null,
        };
    }

    isDiscoursePageContext() {
        return this.pageContextDiagnostics?.adapter === 'discourse';
    }

    getSelectionDialogElements(overlay) {
        return {
            panel: overlay.querySelector('.page-context-selection-panel'),
            mode: overlay.querySelector('.page-context-selection-mode'),
            roleMode: overlay.querySelector('.page-context-selection-role-mode'),
            roleRow: overlay.querySelector('.page-context-selection-role-row'),
            count: overlay.querySelector('.page-context-selection-count'),
            countRow: overlay.querySelector('.page-context-selection-count-row'),
            countLabel: overlay.querySelector('.page-context-selection-count-label'),
            rangeStart: overlay.querySelector('.page-context-selection-range-start'),
            rangeEnd: overlay.querySelector('.page-context-selection-range-end'),
            rangeRow: overlay.querySelector('.page-context-selection-range-row'),
            minLikes: overlay.querySelector('.page-context-selection-min-likes'),
            minLikesRow: overlay.querySelector('.page-context-selection-min-likes-row'),
            textValue: overlay.querySelector('.page-context-selection-text-value'),
            textRow: overlay.querySelector('.page-context-selection-text-row'),
            textLabel: overlay.querySelector('.page-context-selection-text-label'),
            manualSort: overlay.querySelector('.page-context-selection-manual-sort'),
            manualSortRow: overlay.querySelector('.page-context-selection-manual-sort-row'),
            includeAncestors: overlay.querySelector('.page-context-selection-include-ancestors'),
            includeAncestorsRow: overlay.querySelector(
                '.page-context-selection-include-ancestors-row'
            ),
            manualList: overlay.querySelector('.page-context-selection-manual-list'),
            summary: overlay.querySelector('.page-context-selection-summary'),
            applyButton: overlay.querySelector('.page-context-selection-apply'),
            refreshButton: overlay.querySelector('.page-context-selection-refresh'),
        };
    }

    getConversationMemoryDialogElements(overlay) {
        return {
            panel: overlay.querySelector('.conversation-memory-panel'),
            mode: overlay.querySelector('.conversation-memory-mode'),
            recentTurns: overlay.querySelector('.conversation-memory-recent-turns'),
            note: overlay.querySelector('.conversation-memory-provider-note'),
            summary: overlay.querySelector('.conversation-memory-summary'),
            applyButton: overlay.querySelector('.conversation-memory-apply'),
        };
    }

    readConversationMemorySettings(overlay) {
        const elements = this.getConversationMemoryDialogElements(overlay);
        const parsedTurns = Number.parseInt(elements.recentTurns?.value, 10);
        return {
            mode: elements.mode?.value === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE,
            recentTurns: Math.min(
                CONTEXT_RECENT_TURNS_LIMITS.MAX,
                Math.max(
                    CONTEXT_RECENT_TURNS_LIMITS.MIN,
                    Number.isFinite(parsedTurns) ? parsedTurns : DEFAULT_CONTEXT_RECENT_TURNS
                )
            ),
        };
    }

    getConversationMemoryProvider() {
        return (
            this.pageContextDiagnostics?.conversationMemory?.provider ||
            this.pageContextDiagnostics?.requestContext?.provider ||
            'web'
        );
    }

    updateConversationMemoryPreview(overlay) {
        const elements = this.getConversationMemoryDialogElements(overlay);
        if (!elements.panel) return;
        const settings = this.readConversationMemorySettings(overlay);
        const provider = this.getConversationMemoryProvider();
        const isWeb = provider === 'web';
        const numberFormat = new Intl.NumberFormat();
        if (isWeb) {
            elements.note.textContent = t('conversationMemoryWebNote');
            elements.summary.textContent = t('conversationMemoryWebStatus');
        } else {
            elements.note.textContent = t('conversationMemoryApiNote');
            elements.summary.textContent =
                settings.mode === 'recent'
                    ? t('conversationMemoryRecentStatus').replace(
                          '{count}',
                          numberFormat.format(settings.recentTurns)
                      )
                    : t('conversationMemorySummaryStatus').replace(
                          '{count}',
                          numberFormat.format(settings.recentTurns)
                      );
        }
        elements.panel.dataset.provider = provider;
        elements.panel.setAttribute('aria-disabled', isWeb ? 'true' : 'false');
        elements.recentTurns.disabled = isWeb;
        elements.mode.disabled = isWeb;
        elements.applyButton.disabled = isWeb;
    }

    populateConversationMemorySettings(overlay) {
        const elements = this.getConversationMemoryDialogElements(overlay);
        if (!elements.panel) return;
        const current = this.pageContextDiagnostics?.conversationMemory || {
            mode: DEFAULT_CONTEXT_MODE,
            recentTurns: DEFAULT_CONTEXT_RECENT_TURNS,
        };
        elements.mode.value = current.mode === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE;
        elements.recentTurns.min = String(CONTEXT_RECENT_TURNS_LIMITS.MIN);
        elements.recentTurns.max = String(CONTEXT_RECENT_TURNS_LIMITS.MAX);
        elements.recentTurns.value = String(
            Math.min(
                CONTEXT_RECENT_TURNS_LIMITS.MAX,
                Math.max(
                    CONTEXT_RECENT_TURNS_LIMITS.MIN,
                    Number(current.recentTurns) || DEFAULT_CONTEXT_RECENT_TURNS
                )
            )
        );
        this.updateConversationMemoryPreview(overlay);
    }

    configurePageContextSelectionOptions(overlay) {
        const elements = this.getSelectionDialogElements(overlay);
        if (!elements.mode) return;
        const discourse = this.isDiscoursePageContext();
        const options = discourse
            ? [
                  ['top-liked', t('discourseSelectionModeTopLiked')],
                  ['all', t('discourseSelectionModeAll')],
                  ['recent', t('discourseSelectionModeRecent')],
                  ['range', t('discourseSelectionModeRange')],
                  ['op-only', t('discourseSelectionModeOpOnly')],
                  ['liked', t('discourseSelectionModeLiked')],
                  ['min-likes', t('discourseSelectionModeMinLikes')],
                  ['author', t('discourseSelectionModeAuthor')],
                  ['keyword', t('discourseSelectionModeKeyword')],
                  ['manual', t('discourseSelectionModeManual')],
                  ['important', t('discourseSelectionModeImportant')],
              ]
            : [
                  ['recent', t('pageContextSelectionModeRecent')],
                  ['all', t('pageContextSelectionModeAll')],
                  ['range', t('pageContextSelectionModeRange')],
                  ['manual', t('pageContextSelectionModeManual')],
              ];
        elements.mode.replaceChildren(
            ...options.map(([value, label]) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                return option;
            })
        );
        if (elements.roleRow) elements.roleRow.hidden = discourse;
        if (elements.includeAncestorsRow) elements.includeAncestorsRow.hidden = !discourse;
    }

    readPageContextSelection(overlay) {
        const elements = this.getSelectionDialogElements(overlay);
        const mode =
            elements.mode?.value || (this.isDiscoursePageContext() ? 'top-liked' : 'recent');
        const start = Math.max(1, Number(elements.rangeStart?.value) || 1);
        const selection = {
            mode,
            roleMode: elements.roleMode?.value === 'user-only' ? 'user-only' : 'all',
            count: Math.max(
                1,
                Number(elements.count?.value) || (this.isDiscoursePageContext() ? 30 : 10)
            ),
            start,
            end: Math.max(start, Number(elements.rangeEnd?.value) || start),
            minLikes: Math.max(1, Number(elements.minLikes?.value) || 1),
            author: mode === 'author' ? String(elements.textValue?.value || '').trim() : '',
            keyword: mode === 'keyword' ? String(elements.textValue?.value || '').trim() : '',
            manualSort: elements.manualSort?.value || 'floor',
            includeReplyAncestors: elements.includeAncestors?.checked === true,
            unitIds: [],
        };
        if (mode === 'manual' && elements.manualList) {
            selection.unitIds = [
                ...elements.manualList.querySelectorAll('input[type="checkbox"]:checked'),
            ]
                .map((input) => input.value)
                .filter(Boolean);
        }
        return selection;
    }

    addSelectedReplyAncestors(selectedUnits, units) {
        const byPostNumber = new Map(
            units.map((unit) => [Number(unit.postNumber || unit.index), unit])
        );
        const selected = new Map(selectedUnits.map((unit) => [unit.id, unit]));
        for (const unit of [...selected.values()]) {
            let parentNumber = Number(unit.replyToPostNumber) || 0;
            const visited = new Set();
            while (parentNumber > 0 && !visited.has(parentNumber)) {
                visited.add(parentNumber);
                const parent = byPostNumber.get(parentNumber);
                if (!parent) break;
                selected.set(parent.id, parent);
                parentNumber = Number(parent.replyToPostNumber) || 0;
            }
        }
        return [...selected.values()];
    }

    getSelectedPageContextUnits(selection, units) {
        if (!this.isDiscoursePageContext()) {
            if (selection.mode === 'all') return units;
            if (selection.mode === 'range') {
                return units.filter(
                    (unit) => unit.index >= selection.start && unit.index <= selection.end
                );
            }
            if (selection.mode === 'manual') {
                const ids = new Set(selection.unitIds || []);
                return units.filter((unit) => ids.has(unit.id));
            }
            return units.slice(Math.max(0, units.length - selection.count));
        }

        let selected;
        if (selection.mode === 'all') {
            selected = [...units];
        } else if (selection.mode === 'recent') {
            selected = units.slice(Math.max(0, units.length - selection.count));
        } else if (selection.mode === 'range') {
            selected = units.filter(
                (unit) => unit.index >= selection.start && unit.index <= selection.end
            );
        } else if (selection.mode === 'op-only') {
            selected = units.filter((unit) => unit.isOp === true);
        } else if (selection.mode === 'liked') {
            selected = units.filter((unit) => Number(unit.likeCount) > 0);
        } else if (selection.mode === 'min-likes') {
            selected = units.filter(
                (unit) => Number(unit.likeCount) >= Number(selection.minLikes || 1)
            );
        } else if (selection.mode === 'author') {
            const author = String(selection.author || '').toLowerCase();
            selected = author
                ? units.filter(
                      (unit) =>
                          String(unit.username || '').toLowerCase() === author ||
                          String(unit.name || '').toLowerCase() === author
                  )
                : [];
        } else if (selection.mode === 'keyword') {
            const keyword = String(selection.keyword || '').toLowerCase();
            selected = keyword
                ? units.filter((unit) =>
                      String(unit.searchText || unit.preview || '')
                          .toLowerCase()
                          .includes(keyword)
                  )
                : [];
        } else if (selection.mode === 'manual') {
            const ids = new Set(selection.unitIds || []);
            selected = units.filter((unit) => ids.has(unit.id));
        } else if (selection.mode === 'important') {
            selected = [...units]
                .sort(
                    (left, right) =>
                        Number(right.importanceScore || 0) - Number(left.importanceScore || 0) ||
                        Number(left.index) - Number(right.index)
                )
                .slice(0, selection.count);
        } else {
            const opUnit =
                units.find((unit) => unit.isMainPost === true || Number(unit.index) === 1) ||
                units.find((unit) => unit.isOp === true);
            const liked = units
                .filter(
                    (unit) =>
                        unit.isMainPost !== true &&
                        Number(unit.index) !== 1 &&
                        Number(unit.likeCount) > 0
                )
                .sort(
                    (left, right) =>
                        Number(right.likeCount) - Number(left.likeCount) ||
                        Number(left.index) - Number(right.index)
                )
                .slice(0, selection.count);
            selected = opUnit ? [opUnit, ...liked] : liked;
        }

        if (selection.includeReplyAncestors) {
            selected = this.addSelectedReplyAncestors(selected, units);
        }
        return [...new Map(selected.map((unit) => [unit.id, unit])).values()].sort(
            (left, right) => Number(left.index) - Number(right.index)
        );
    }

    getSortedManualUnits(units, sortMode) {
        const sorted = [...units];
        if (sortMode === 'likes') {
            return sorted.sort(
                (left, right) =>
                    Number(right.likeCount || 0) - Number(left.likeCount || 0) ||
                    Number(left.index) - Number(right.index)
            );
        }
        if (sortMode === 'importance') {
            return sorted.sort(
                (left, right) =>
                    Number(right.importanceScore || 0) - Number(left.importanceScore || 0) ||
                    Number(left.index) - Number(right.index)
            );
        }
        return sorted.sort((left, right) => Number(left.index) - Number(right.index));
    }

    renderPageContextManualUnits(overlay, units, selectedIds = new Set()) {
        const elements = this.getSelectionDialogElements(overlay);
        if (!elements.manualList) return;
        const sortMode = elements.manualSort?.value || 'floor';
        const visibleUnits = this.isDiscoursePageContext()
            ? this.getSortedManualUnits(units, sortMode)
            : units;
        elements.manualList.innerHTML = '';
        for (const unit of visibleUnits) {
            const row = document.createElement('label');
            row.className = 'page-context-selection-unit';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = unit.id;
            checkbox.checked = selectedIds.has(unit.id);
            const body = document.createElement('span');
            body.className = 'page-context-selection-unit-body';
            const title = document.createElement('strong');
            if (this.isDiscoursePageContext()) {
                const meta = [
                    unit.isOp ? 'OP' : '',
                    Number(unit.likeCount) > 0 ? `👍${unit.likeCount}` : '',
                    Number(unit.boostCount) > 0 ? `🚀${unit.boostCount}` : '',
                    Number(unit.replyReceivedCount) > 0
                        ? t('discourseSelectionReplyCount').replace(
                              '{count}',
                              unit.replyReceivedCount
                          )
                        : '',
                ].filter(Boolean);
                title.textContent = `${unit.label || `#${unit.index}`}${
                    meta.length ? ` · ${meta.join(' · ')}` : ''
                }`;
            } else {
                title.textContent =
                    unit.label || t('pageContextSelectionRound').replace('{index}', unit.index);
            }
            const preview = document.createElement('span');
            preview.textContent = unit.preview || t('pageContextSelectionEmptyPreview');
            body.append(title, preview);
            row.append(checkbox, body);
            elements.manualList.append(row);
        }
    }

    updatePageContextSelectionPreview(overlay) {
        const diagnostics = this.pageContextDiagnostics || {};
        const units = Array.isArray(diagnostics.sourceSelection?.units)
            ? diagnostics.sourceSelection.units
            : [];
        const elements = this.getSelectionDialogElements(overlay);
        if (!elements.panel || units.length === 0) return;

        const selection = this.readPageContextSelection(overlay);
        const countModes = this.isDiscoursePageContext()
            ? new Set(['top-liked', 'recent', 'important'])
            : new Set(['recent']);
        elements.countRow.hidden = !countModes.has(selection.mode);
        elements.rangeRow.hidden = selection.mode !== 'range';
        elements.minLikesRow.hidden = selection.mode !== 'min-likes';
        elements.textRow.hidden = !['author', 'keyword'].includes(selection.mode);
        elements.manualSortRow.hidden =
            selection.mode !== 'manual' || !this.isDiscoursePageContext();
        elements.manualList.hidden = selection.mode !== 'manual';
        if (elements.textLabel) {
            elements.textLabel.textContent =
                selection.mode === 'author'
                    ? t('discourseSelectionAuthorLabel')
                    : t('discourseSelectionKeywordLabel');
        }
        if (elements.countLabel) {
            elements.countLabel.textContent =
                selection.mode === 'top-liked'
                    ? t('discourseSelectionTopLikedCount')
                    : selection.mode === 'important'
                      ? t('discourseSelectionImportantCount')
                      : this.isDiscoursePageContext()
                        ? t('discourseSelectionRecentCount')
                        : t('pageContextSelectionRecentCount');
        }

        const selectedUnits = this.getSelectedPageContextUnits(selection, units);
        const characterCount = selectedUnits.reduce(
            (total, unit) => total + (Number(unit.characterCount) || 0),
            0
        );
        const assetCount = selectedUnits.reduce(
            (total, unit) => total + (Number(unit.assetCount) || 0),
            0
        );
        const numberFormat = new Intl.NumberFormat();
        if (this.isDiscoursePageContext()) {
            const totalLikes = selectedUnits.reduce(
                (total, unit) => total + (Number(unit.likeCount) || 0),
                0
            );
            elements.summary.textContent = t('discourseSelectionSummary')
                .replace('{selected}', numberFormat.format(selectedUnits.length))
                .replace('{total}', numberFormat.format(units.length))
                .replace('{characters}', numberFormat.format(characterCount))
                .replace('{assets}', numberFormat.format(assetCount))
                .replace('{likes}', numberFormat.format(totalLikes));
        } else {
            const messageCount = selectedUnits.reduce(
                (total, unit) =>
                    total +
                    (selection.roleMode === 'user-only'
                        ? Number(unit.userMessageCount) || 0
                        : Number(unit.messageCount) || 0),
                0
            );
            elements.summary.textContent = t('pageContextSelectionSummary')
                .replace('{selected}', numberFormat.format(selectedUnits.length))
                .replace('{total}', numberFormat.format(units.length))
                .replace('{messages}', numberFormat.format(messageCount))
                .replace('{characters}', numberFormat.format(characterCount))
                .replace('{assets}', numberFormat.format(assetCount));
        }
        if (characterCount > PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS) {
            elements.summary.textContent += ` ${t('pageContextLongSourcePreview')
                .replace('{count}', numberFormat.format(characterCount))
                .replace('{limit}', numberFormat.format(PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS))}`;
            elements.summary.dataset.kind = 'warning';
        } else {
            delete elements.summary.dataset.kind;
        }
        elements.applyButton.disabled = selectedUnits.length === 0;
    }

    populatePageContextSelection(overlay) {
        const diagnostics = this.pageContextDiagnostics || {};
        const units = Array.isArray(diagnostics.sourceSelection?.units)
            ? diagnostics.sourceSelection.units
            : [];
        const discourse = this.isDiscoursePageContext();
        const current = diagnostics.sourceSelection?.current || {
            mode: discourse ? 'top-liked' : 'recent',
            count: discourse ? 30 : 10,
            roleMode: 'all',
        };
        const elements = this.getSelectionDialogElements(overlay);
        if (!elements.panel) return;

        elements.panel.hidden = units.length === 0;
        if (elements.panel.hidden) return;

        this.configurePageContextSelectionOptions(overlay);
        elements.mode.value = current.mode || (discourse ? 'top-liked' : 'recent');
        elements.count.max = String(discourse ? 9999 : Math.max(1, units.length));
        elements.count.value = String(Math.max(1, Number(current.count) || (discourse ? 30 : 10)));
        const maxIndex = Math.max(1, ...units.map((unit) => Number(unit.index) || 1));
        elements.rangeStart.max = String(maxIndex);
        elements.rangeEnd.max = String(maxIndex);
        elements.rangeStart.value = String(Math.max(1, Number(current.start) || 1));
        elements.rangeEnd.value = String(Math.max(1, Number(current.end) || maxIndex));
        elements.roleMode.value = current.roleMode === 'user-only' ? 'user-only' : 'all';
        elements.minLikes.value = String(Math.max(1, Number(current.minLikes) || 1));
        elements.textValue.value = current.author || current.keyword || '';
        elements.manualSort.value = current.manualSort || 'floor';
        elements.includeAncestors.checked = current.includeReplyAncestors === true;

        const selectedIds = new Set(Array.isArray(current.unitIds) ? current.unitIds : []);
        this.renderPageContextManualUnits(overlay, units, selectedIds);
        this.updatePageContextSelectionPreview(overlay);
    }

    ensurePageContextDiagnosticsDialog() {
        if (this.diagnosticsDialog?.isConnected) return this.diagnosticsDialog;

        const overlay = document.createElement('div');
        overlay.id = 'page-context-diagnostics-overlay';
        overlay.className = 'page-context-diagnostics-overlay';
        overlay.hidden = true;
        overlay.innerHTML = `
            <section class="page-context-diagnostics-dialog" role="dialog" aria-modal="true" aria-labelledby="page-context-diagnostics-title">
                <header class="page-context-diagnostics-header">
                    <h2 id="page-context-diagnostics-title"></h2>
                    <button type="button" class="page-context-diagnostics-close" aria-label=""></button>
                </header>
                <div class="page-context-diagnostics-body">
                    <section class="page-context-selection-panel" hidden>
                    <h3 class="page-context-selection-title"></h3>
                    <div class="page-context-selection-grid">
                        <label>
                            <span class="page-context-selection-mode-label"></span>
                            <select class="page-context-selection-mode"></select>
                        </label>
                        <label class="page-context-selection-role-row">
                            <span class="page-context-selection-role-label"></span>
                            <select class="page-context-selection-role-mode">
                                <option value="all"></option>
                                <option value="user-only"></option>
                            </select>
                        </label>
                        <label class="page-context-selection-count-row">
                            <span class="page-context-selection-count-label"></span>
                            <input class="page-context-selection-count" type="number" min="1" value="10">
                        </label>
                        <div class="page-context-selection-range-row" hidden>
                            <label>
                                <span class="page-context-selection-start-label"></span>
                                <input class="page-context-selection-range-start" type="number" min="1" value="1">
                            </label>
                            <label>
                                <span class="page-context-selection-end-label"></span>
                                <input class="page-context-selection-range-end" type="number" min="1" value="1">
                            </label>
                        </div>
                        <label class="page-context-selection-min-likes-row" hidden>
                            <span class="page-context-selection-min-likes-label"></span>
                            <input class="page-context-selection-min-likes" type="number" min="1" value="1">
                        </label>
                        <label class="page-context-selection-text-row" hidden>
                            <span class="page-context-selection-text-label"></span>
                            <input class="page-context-selection-text-value" type="text">
                        </label>
                        <label class="page-context-selection-manual-sort-row" hidden>
                            <span class="page-context-selection-manual-sort-label"></span>
                            <select class="page-context-selection-manual-sort">
                                <option value="floor"></option>
                                <option value="likes"></option>
                                <option value="importance"></option>
                            </select>
                        </label>
                        <label class="page-context-selection-include-ancestors-row page-context-selection-checkbox-row" hidden>
                            <input class="page-context-selection-include-ancestors" type="checkbox">
                            <span class="page-context-selection-include-ancestors-label"></span>
                        </label>
                    </div>
                    <div class="page-context-selection-manual-list" hidden></div>
                    <div class="page-context-selection-summary" role="status" aria-live="polite"></div>
                    <div class="page-context-selection-actions">
                        <button type="button" class="page-context-selection-refresh"></button>
                        <button type="button" class="page-context-selection-apply"></button>
                    </div>
                </section>
                <section class="conversation-memory-panel">
                    <h3 class="conversation-memory-title"></h3>
                    <div class="conversation-memory-grid">
                        <label>
                            <span class="conversation-memory-mode-label"></span>
                            <select class="conversation-memory-mode">
                                <option value="summary"></option>
                                <option value="recent"></option>
                            </select>
                        </label>
                        <label>
                            <span class="conversation-memory-turns-label"></span>
                            <input class="conversation-memory-recent-turns" type="number" min="1" max="50" value="10">
                        </label>
                    </div>
                    <p class="conversation-memory-provider-note"></p>
                    <div class="conversation-memory-summary" role="status" aria-live="polite"></div>
                    <div class="conversation-memory-actions">
                        <button type="button" class="conversation-memory-apply"></button>
                    </div>
                </section>
                <details class="page-context-diagnostics-details">
                    <summary class="page-context-diagnostics-summary"></summary>
                    <pre class="page-context-diagnostics-content" tabindex="0"></pre>
                    </details>
                </div>
                <footer class="page-context-diagnostics-actions">
                    <span class="page-context-diagnostics-feedback" role="status" aria-live="polite"></span>
                    <button type="button" class="page-context-diagnostics-disable"></button>
                    <button type="button" class="page-context-diagnostics-copy"></button>
                    <button type="button" class="page-context-diagnostics-done"></button>
                </footer>
            </section>`;

        const title = overlay.querySelector('#page-context-diagnostics-title');
        const closeButton = overlay.querySelector('.page-context-diagnostics-close');
        const disableButton = overlay.querySelector('.page-context-diagnostics-disable');
        const copyButton = overlay.querySelector('.page-context-diagnostics-copy');
        const doneButton = overlay.querySelector('.page-context-diagnostics-done');
        const selectionElements = this.getSelectionDialogElements(overlay);
        const memoryElements = this.getConversationMemoryDialogElements(overlay);

        title.textContent = t('pageContextDiagnosticsTitle');
        closeButton.textContent = '×';
        closeButton.setAttribute('aria-label', t('pageContextDiagnosticsClose'));
        disableButton.textContent = t('pageContextDiagnosticsDisable');
        copyButton.textContent = t('pageContextDiagnosticsCopy');
        doneButton.textContent = t('pageContextDiagnosticsClose');
        overlay.querySelector('.page-context-selection-title').textContent = t(
            'pageContextSelectionTitle'
        );
        overlay.querySelector('.page-context-selection-mode-label').textContent = t(
            'pageContextSelectionMode'
        );
        overlay.querySelector('.page-context-selection-role-label').textContent = t(
            'pageContextSelectionRoles'
        );
        overlay.querySelector('.page-context-selection-count-label').textContent = t(
            'pageContextSelectionRecentCount'
        );
        overlay.querySelector('.page-context-selection-start-label').textContent = t(
            'pageContextSelectionStart'
        );
        overlay.querySelector('.page-context-selection-end-label').textContent =
            t('pageContextSelectionEnd');
        overlay.querySelector('.page-context-selection-min-likes-label').textContent = t(
            'discourseSelectionMinLikesLabel'
        );
        overlay.querySelector('.page-context-selection-text-label').textContent = t(
            'discourseSelectionKeywordLabel'
        );
        overlay.querySelector('.page-context-selection-manual-sort-label').textContent = t(
            'discourseSelectionManualSort'
        );
        overlay.querySelector('.page-context-selection-include-ancestors-label').textContent = t(
            'discourseSelectionIncludeAncestors'
        );
        overlay.querySelector('.page-context-diagnostics-summary').textContent = t(
            'pageContextDiagnosticsRaw'
        );
        const roleOptions = selectionElements.roleMode.options;
        roleOptions[0].textContent = t('pageContextSelectionRoleAll');
        roleOptions[1].textContent = t('pageContextSelectionRoleUserOnly');
        const sortOptions = selectionElements.manualSort.options;
        sortOptions[0].textContent = t('discourseSelectionSortFloor');
        sortOptions[1].textContent = t('discourseSelectionSortLikes');
        sortOptions[2].textContent = t('discourseSelectionSortImportance');
        selectionElements.refreshButton.textContent = t('pageContextSelectionRefresh');
        selectionElements.applyButton.textContent = t('pageContextSelectionApply');
        overlay.querySelector('.conversation-memory-title').textContent =
            t('conversationMemoryTitle');
        overlay.querySelector('.conversation-memory-mode-label').textContent =
            t('conversationMemoryMode');
        overlay.querySelector('.conversation-memory-turns-label').textContent =
            t('conversationMemoryTurns');
        memoryElements.mode.options[0].textContent = t('contextModeSummary');
        memoryElements.mode.options[1].textContent = t('contextModeRecent');
        memoryElements.applyButton.textContent = t('conversationMemoryApply');

        closeButton.addEventListener('click', () => this.closePageContextDiagnostics());
        doneButton.addEventListener('click', () => this.closePageContextDiagnostics());
        disableButton.addEventListener('click', () => {
            this.closePageContextDiagnostics({ restoreFocus: false });
            this.pageContextSelectionCallbacks?.onDisable?.();
            this.pageContextBtn?.focus?.();
        });
        copyButton.addEventListener('click', async () => {
            const feedback = overlay.querySelector('.page-context-diagnostics-feedback');
            try {
                await copyToClipboard(JSON.stringify(this.pageContextDiagnostics || {}, null, 2));
                feedback.textContent = t('pageContextDiagnosticsCopied');
            } catch {
                feedback.textContent = t('pageContextDiagnosticsCopyFailed');
            }
        });
        selectionElements.panel.addEventListener('input', () =>
            this.updatePageContextSelectionPreview(overlay)
        );
        memoryElements.panel.addEventListener('input', () =>
            this.updateConversationMemoryPreview(overlay)
        );
        memoryElements.panel.addEventListener('change', () =>
            this.updateConversationMemoryPreview(overlay)
        );
        selectionElements.panel.addEventListener('change', (changeEvent) => {
            if (
                changeEvent.target === selectionElements.manualSort &&
                this.isDiscoursePageContext()
            ) {
                const units = Array.isArray(this.pageContextDiagnostics?.sourceSelection?.units)
                    ? this.pageContextDiagnostics.sourceSelection.units
                    : [];
                const selectedIds = new Set(
                    [
                        ...selectionElements.manualList.querySelectorAll(
                            'input[type="checkbox"]:checked'
                        ),
                    ]
                        .map((input) => input.value)
                        .filter(Boolean)
                );
                this.renderPageContextManualUnits(overlay, units, selectedIds);
            }
            this.updatePageContextSelectionPreview(overlay);
        });
        memoryElements.applyButton.addEventListener('click', () => {
            const memorySettings = this.readConversationMemorySettings(overlay);
            this.pageContextSelectionCallbacks?.onMemoryApply?.(memorySettings);
            this.populateConversationMemorySettings(overlay);
        });
        selectionElements.applyButton.addEventListener('click', () => {
            const selection = this.readPageContextSelection(overlay);
            const memorySettings = this.readConversationMemorySettings(overlay);
            this.pageContextSelectionCallbacks?.onApply?.(selection, memorySettings);
            this.closePageContextDiagnostics();
        });
        selectionElements.refreshButton.addEventListener('click', () => {
            const selection = this.readPageContextSelection(overlay);
            const memorySettings = this.readConversationMemorySettings(overlay);
            this.pageContextSelectionCallbacks?.onRefresh?.(selection, memorySettings);
            this.closePageContextDiagnostics();
        });
        overlay.addEventListener('click', (clickEvent) => {
            if (clickEvent.target === overlay) this.closePageContextDiagnostics();
        });
        overlay.addEventListener('keydown', (keyEvent) => {
            if (keyEvent.key === 'Escape') this.closePageContextDiagnostics();
        });

        document.body.appendChild(overlay);
        this.diagnosticsDialog = overlay;
        return overlay;
    }

    renderPageContextDiagnostics(
        overlay,
        { clearFeedback = false, refreshSourceSelection = true } = {}
    ) {
        if (!overlay || !this.pageContextDiagnostics) return false;
        const content = overlay.querySelector('.page-context-diagnostics-content');
        const feedback = overlay.querySelector('.page-context-diagnostics-feedback');
        content.textContent = JSON.stringify(this.pageContextDiagnostics, null, 2);
        if (clearFeedback) feedback.textContent = '';
        if (refreshSourceSelection) this.populatePageContextSelection(overlay);
        this.populateConversationMemorySettings(overlay);
        return true;
    }

    openPageContextDiagnostics() {
        if (!this.pageContextDiagnostics) return false;

        const overlay = this.ensurePageContextDiagnosticsDialog();
        this.renderPageContextDiagnostics(overlay, { clearFeedback: true });
        this.diagnosticsReturnFocus =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        overlay.hidden = false;
        document.body.classList.add('page-context-diagnostics-open');
        overlay.querySelector('.page-context-diagnostics-body')?.scrollTo?.({ top: 0 });
        overlay.querySelector('.page-context-diagnostics-close')?.focus();
        return true;
    }

    closePageContextDiagnostics({ restoreFocus = true } = {}) {
        if (!this.diagnosticsDialog) return;
        const wasOpen = !this.diagnosticsDialog.hidden;
        this.diagnosticsDialog.hidden = true;
        document.body.classList.remove('page-context-diagnostics-open');
        if (wasOpen && restoreFocus) {
            const target =
                this.diagnosticsReturnFocus?.isConnected === true
                    ? this.diagnosticsReturnFocus
                    : this.statusDiv || this.pageContextBtn;
            target?.focus?.();
        }
        this.diagnosticsReturnFocus = null;
    }

    clear() {
        if (this.historyDiv) this.historyDiv.innerHTML = '';
    }

    isNearBottom(threshold = BOTTOM_FOLLOW_THRESHOLD_PX) {
        if (!this.historyDiv) return null;

        const distanceFromBottom =
            this.historyDiv.scrollHeight - this.historyDiv.scrollTop - this.historyDiv.clientHeight;

        return distanceFromBottom <= threshold;
    }

    getScrollState() {
        if (!this.historyDiv) return null;

        return {
            scrollTop: this.historyDiv.scrollTop,
            scrollHeight: this.historyDiv.scrollHeight,
            clientHeight: this.historyDiv.clientHeight,
            isNearBottom: this.isNearBottom(),
        };
    }

    handleHistoryScroll() {
        if (!this.historyDiv) return;

        const currentScrollTop = this.historyDiv.scrollTop;
        const movedUp = currentScrollTop < this.lastHistoryScrollTop - UPWARD_SCROLL_EPSILON_PX;
        const movedDown = currentScrollTop > this.lastHistoryScrollTop + UPWARD_SCROLL_EPSILON_PX;
        this.lastHistoryScrollTop = currentScrollTop;

        if (movedUp) {
            this.userPausedBottomFollowing = true;
            this.pauseBottomFollowing();
            return;
        }

        if (this.userPausedBottomFollowing) {
            if (movedDown && this.isNearBottom(BOTTOM_RESUME_THRESHOLD_PX)) {
                this.userPausedBottomFollowing = false;
                this.shouldFollowBottom = true;
            } else {
                this.pauseBottomFollowing();
            }
            return;
        }

        if (this.isNearBottom()) {
            this.shouldFollowBottom = true;
            return;
        }
        this.pauseBottomFollowing();
    }

    cancelScheduledBottomScroll() {
        if (this.scrollFrame === null) return;
        window.cancelAnimationFrame(this.scrollFrame);
        this.scrollFrame = null;
    }

    pauseBottomFollowing() {
        this.shouldFollowBottom = false;
        this.cancelScheduledBottomScroll();
    }

    pauseBottomFollowingFromUser() {
        if (this.historyDiv) {
            this.lastHistoryScrollTop = this.historyDiv.scrollTop;
        }
        this.userPausedBottomFollowing = true;
        this.pauseBottomFollowing();
    }

    initScrollObservers() {
        if (!this.historyDiv) return;

        if (typeof MutationObserver !== 'undefined') {
            const mutationObserver = new MutationObserver(() => {
                this.observeScrollableChildren();
                this.followStreamingContent();
            });
            mutationObserver.observe(this.historyDiv, {
                childList: true,
                subtree: true,
                characterData: true,
            });
        }

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.followStreamingContent());
            this.resizeObserver.observe(this.historyDiv);
            this.observeScrollableChildren();
        }
    }

    observeScrollableChildren() {
        if (!this.resizeObserver || !this.historyDiv) return;

        Array.from(this.historyDiv.children).forEach((child) => {
            if (this.observedResizeElements.has(child)) return;
            this.observedResizeElements.add(child);
            this.resizeObserver.observe(child);
        });
    }

    scheduleBottomScroll(behavior = 'instant') {
        if (!this.historyDiv) return;
        if (!this.shouldFollowBottom) return;
        if (this.scrollFrame !== null) return;

        this.scrollFrame = window.requestAnimationFrame(() => {
            this.scrollFrame = null;
            if (!this.historyDiv || !this.shouldFollowBottom) return;
            this.historyDiv.scrollTo({
                top: this.historyDiv.scrollHeight,
                behavior,
            });
        });
    }

    followStreamingContent() {
        if (!this.shouldFollowBottom) return;
        this.scheduleBottomScroll('instant');
    }

    restoreScrollState(state) {
        if (!this.historyDiv || !state) return;

        setTimeout(() => {
            if (state.isNearBottom) {
                this.userPausedBottomFollowing = false;
                this.lastHistoryScrollTop = this.historyDiv.scrollTop;
                this.shouldFollowBottom = true;
                this.scheduleBottomScroll('instant');
                return;
            }

            this.userPausedBottomFollowing = true;
            this.pauseBottomFollowing();
            const maxScrollTop = Math.max(
                0,
                this.historyDiv.scrollHeight - this.historyDiv.clientHeight
            );
            this.historyDiv.scrollTop = Math.min(state.scrollTop, maxScrollTop);
            this.lastHistoryScrollTop = this.historyDiv.scrollTop;
        }, 50);
    }

    scrollToBottom(options = {}) {
        if (this.historyDiv) {
            setTimeout(() => {
                if (options.mode === 'bottom') {
                    this.userPausedBottomFollowing = false;
                    this.lastHistoryScrollTop = this.historyDiv.scrollTop;
                    this.shouldFollowBottom = true;
                    this.scheduleBottomScroll('instant');
                    return;
                }

                // Scroll to the start of the last message to ensure visibility from the beginning
                const lastMsg = this.historyDiv.lastElementChild;
                if (lastMsg) {
                    this.historyDiv.scrollTo({
                        top: lastMsg.offsetTop - 20,
                        behavior: 'smooth',
                    });
                } else {
                    this.historyDiv.scrollTop = this.historyDiv.scrollHeight;
                }
            }, 50);
        }
    }

    scrollToSessionMessage(messageIndex) {
        if (!this.historyDiv || !Number.isInteger(messageIndex)) return false;
        const target = this.historyDiv.querySelector(
            `.msg[data-session-message-index="${messageIndex}"]`
        );
        if (!target) return false;

        this.pauseBottomFollowingFromUser();
        this.historyDiv.scrollTo({
            top: Math.max(0, target.offsetTop - 20),
            behavior: 'smooth',
        });
        return true;
    }

    resetInput() {
        if (this.inputFn) {
            this.inputFn.value = '';
            this.inputFn.style.height = 'auto';
            this.updateFooterOffset();
            this.inputFn.focus();
        }
        this.syncSendEnabled();
    }

    setHasAttachments(hasAttachments) {
        this.hasAttachments = hasAttachments === true;
        this.syncSendEnabled();
    }

    setAdditionalSendableCheck(check) {
        this.additionalSendableCheck = typeof check === 'function' ? check : null;
        this.syncSendEnabled();
    }

    hasSendableContent() {
        const text = this.inputFn?.value?.trim() || '';
        if (text) return true;
        if (this.hasAttachments) return true;
        if (this.imagePreview?.classList.contains('has-image')) return true;
        if (this.additionalSendableCheck?.() === true) return true;
        return false;
    }

    syncSendEnabled() {
        if (!this.sendBtn) return;
        // Stop must always be clickable while generating.
        if (this.sendBtn.classList.contains('generating')) {
            this.sendBtn.disabled = false;
            this.sendBtn.setAttribute('aria-disabled', 'false');
            return;
        }
        // Keep the button enabled so click always fires and can show "enter a
        // message" feedback. Visual/aria still reflect empty vs ready state.
        const canSend = this.hasSendableContent();
        this.sendBtn.disabled = false;
        this.sendBtn.setAttribute('aria-disabled', canSend ? 'false' : 'true');
        this.sendBtn.classList.toggle('is-empty', !canSend);
    }

    togglePageContext(isActive) {
        if (this.pageContextBtn) {
            this.pageContextBtn.classList.toggle('active', isActive);
            this.pageContextBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    toggleLiveArtifacts(isActive) {
        if (this.liveArtifactsBtn) {
            this.liveArtifactsBtn.classList.toggle('active', isActive);
            this.liveArtifactsBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    setLoading(isLoading) {
        if (isLoading) {
            this.statusIsThinking = true;
            this.updateStatus(''); // Clear status text, only show spinner
            if (this.statusDiv) this.statusDiv.classList.add('thinking');

            if (this.sendBtn) {
                this.sendBtn.innerHTML = TemplateIcons.STOP;
                this.sendBtn.title = t('stopGenerating');
                this.sendBtn.classList.add('generating');
                this.sendBtn.disabled = false;
            }
        } else {
            this.statusIsThinking = false;
            if (this.statusDiv) this.statusDiv.classList.remove('thinking');
            this.updateStatus('');

            if (this.sendBtn) {
                this.sendBtn.innerHTML = TemplateIcons.SEND;
                this.sendBtn.title = t('sendMessage');
                this.sendBtn.classList.remove('generating');
            }
            this.syncSendEnabled();
        }
    }
}
