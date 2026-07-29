import { t } from '../core/i18n.js';
import {
    DEFAULT_COMPOSER_TOOL_LAYOUT,
    getComposerCaptureActionDefinition,
    getComposerCaptureActionState,
    getComposerToolDefinition,
    normalizeComposerToolLayout,
} from '../../shared/settings/composer_tools.js';
import {
    createSystemPromptPreset,
    normalizeSystemPromptPresets,
} from '../../shared/settings/system_prompt_presets.js';
import { positionComposerMenu } from './composer_menu.js';

const RESPONSIVE_TOOL_PRIORITY = Object.freeze({
    page: 100,
    control: 80,
    presets: 60,
    artifacts: 40,
    quote: 30,
    screen: 20,
    capture: 10,
});

function createButton(label, className = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    return button;
}

function cloneToolIcon(node) {
    const source = node?.querySelector?.('svg, .tool-icon-img');
    if (!source) return null;
    const wrapper = document.createElement('span');
    wrapper.className = 'composer-tool-editor-icon';
    wrapper.appendChild(source.cloneNode(true));
    return wrapper;
}

export class ComposerToolsController {
    constructor(app, ui) {
        this.app = app;
        this.ui = ui;
        this.layout = normalizeComposerToolLayout(DEFAULT_COMPOSER_TOOL_LAYOUT);
        this.presets = [];
        this.selectedPresetId = null;
        this.responsiveOverflow = new Set();
        this.resizeObserver = null;
        this.resizeFrame = null;
        this.lastResponsiveWidth = -1;
        this.lastOpenedSubmenu = null;

        this.primary = document.getElementById('tools-row');
        this.toolsContainer = this.primary?.closest('.tools-container') || null;
        this.moreMenu = document.getElementById('tools-more-menu');
        this.moreTrigger = document.getElementById('tools-more-btn');
        this.moreStaticAnchor = document.getElementById('request-preview-btn');
        this.presetWrapper = document.getElementById('preset-dropdown');
        this.presetTrigger = document.getElementById('preset-btn');
        this.presetMenu = document.getElementById('preset-menu');
        this.presetLabel = document.getElementById('preset-btn-label');
        this.captureWrapper = document.getElementById('capture-dropdown');
        this.captureTrigger = document.getElementById('capture-menu-btn');
        this.captureMenu = document.getElementById('capture-menu');
        this.editToolbarButton = document.getElementById('toolbar-edit-btn');
        this.editToolbarDivider = document.getElementById('toolbar-edit-divider');

        this.menuEntries = {
            more: { menu: this.moreMenu, trigger: this.moreTrigger, parent: null },
            presets: {
                menu: this.presetMenu,
                trigger: this.presetTrigger,
                parent: 'more',
            },
            capture: {
                menu: this.captureMenu,
                trigger: this.captureTrigger,
                parent: 'more',
            },
        };

        this.toolNodes = new Map();
        document.querySelectorAll('[data-tool-id]').forEach((node) => {
            const id = node.dataset.toolId;
            if (id && !this.toolNodes.has(id)) this.toolNodes.set(id, node);
        });
        this.captureActionNodes = new Map();
        document.querySelectorAll('[data-capture-action-id]').forEach((node) => {
            const id = node.dataset.captureActionId;
            if (id) this.captureActionNodes.set(id, node);
        });

        this.bindMenuEvents();
        this.bindToolbarEditor();
        document.addEventListener('gemini-language-changed', () => {
            this.applyLayout(this.layout);
            this.renderPresetMenu();
            this.updatePresetLabel();
        });
        this.applyLayout(this.layout);
        this.renderPresetMenu();
        this.bindResponsiveLayout();
    }

    setLayout(layout) {
        this.layout = normalizeComposerToolLayout(layout);
        this.applyLayout(this.layout);
    }

    setPresets(presets) {
        this.presets = normalizeSystemPromptPresets(presets);
        if (!this.presets.some((preset) => preset.id === this.selectedPresetId)) {
            this.selectedPresetId = null;
        }
        this.renderPresetMenu();
        this.updatePresetLabel();
        this.scheduleResponsiveLayout(true);
    }

    setSelectedPreset(id) {
        this.selectedPresetId = this.presets.some((preset) => preset.id === id) ? id : null;
        this.renderPresetMenu();
        this.updatePresetLabel();
        this.scheduleResponsiveLayout(true);
    }

    getSelectedPreset() {
        return this.presets.find((preset) => preset.id === this.selectedPresetId) || null;
    }

    getToolTrigger(id) {
        const node = this.toolNodes.get(id);
        if (!node) return null;
        return node.classList.contains('composer-tool-wrapper')
            ? node.querySelector(':scope > button')
            : node;
    }

    applyLayout(layout) {
        if (!this.primary || !this.moreMenu) return;
        const normalized = normalizeComposerToolLayout(layout);
        this.layout = normalized;

        normalized.primary.forEach((id) => this.placeTool(id, 'primary'));
        normalized.more.forEach((id) => this.placeTool(id, 'more'));
        this.applyCaptureActionLayout(normalized);

        if (this.editToolbarDivider) this.moreMenu.appendChild(this.editToolbarDivider);
        if (this.editToolbarButton) this.moreMenu.appendChild(this.editToolbarButton);
        this.updatePresetLabel();
        this.scheduleResponsiveLayout(true);
    }

    applyCaptureActionLayout(layout = this.layout) {
        if (!this.captureMenu || !this.captureTrigger) return;
        const { order, enabled } = getComposerCaptureActionState(layout);
        const enabledSet = new Set(enabled);
        order.forEach((id) => {
            const node = this.captureActionNodes.get(id);
            if (!node) return;
            node.hidden = !enabledSet.has(id);
            node.setAttribute('aria-hidden', enabledSet.has(id) ? 'false' : 'true');
            this.captureMenu.appendChild(node);
        });
        this.captureTrigger.disabled = enabled.length === 0;
        this.captureTrigger.setAttribute('aria-disabled', enabled.length === 0 ? 'true' : 'false');
        this.captureWrapper?.classList.toggle('is-unavailable', enabled.length === 0);
        if (enabled.length === 0) this.closeMenu('capture');
    }

    placeTool(id, placement, { responsive = false } = {}) {
        const node = this.toolNodes.get(id);
        if (!node) return;
        const wrapper = node.classList.contains('composer-tool-wrapper') ? node : null;
        const trigger = wrapper ? wrapper.querySelector(':scope > button') : node;
        const target = placement === 'primary' ? this.primary : this.moreMenu;

        node.dataset.placement = placement;
        if (responsive) node.dataset.responsiveOverflow = 'true';
        else delete node.dataset.responsiveOverflow;
        trigger.dataset.placement = placement;
        trigger.classList.toggle('tool-btn', placement === 'primary');
        trigger.classList.toggle('tools-menu-item', placement === 'more');
        if (placement === 'more') trigger.setAttribute('role', 'menuitem');
        else trigger.removeAttribute('role');
        if (placement === 'more' && this.moreStaticAnchor?.parentNode === target) {
            target.insertBefore(node, this.moreStaticAnchor);
        } else {
            target.appendChild(node);
        }
    }

    isMenuOpen(name) {
        const menu = this.menuEntries[name]?.menu;
        return Boolean(menu?.isConnected && !menu.hidden);
    }

    isNestedMenu(name) {
        if (name === 'more') return false;
        return this.menuEntries[name]?.trigger?.dataset.placement === 'more';
    }

    positionOpenMenu(name) {
        const entry = this.menuEntries[name];
        if (!entry || entry.menu?.hidden) return;
        positionComposerMenu(entry.menu, entry.trigger, {
            nested: this.isNestedMenu(name),
        });
    }

    openMenu(name) {
        const entry = this.menuEntries[name];
        if (!entry?.menu || !entry.trigger || entry.trigger.disabled) return false;

        if (name === 'more') {
            this.closeMenu('presets');
            this.closeMenu('capture');
        } else {
            const sibling = name === 'presets' ? 'capture' : 'presets';
            this.closeMenu(sibling);
            if (!this.isNestedMenu(name)) this.closeMenu('more');
            this.lastOpenedSubmenu = name;
        }

        if (name === 'presets') this.renderPresetMenu();
        entry.menu.hidden = false;
        entry.trigger.setAttribute('aria-expanded', 'true');
        requestAnimationFrame(() => this.positionOpenMenu(name));
        return true;
    }

    closeMenu(name, { focus = false } = {}) {
        const entry = this.menuEntries[name];
        if (!entry?.menu || !entry.trigger) return;
        if (name === 'more') {
            this.closeMenu('presets');
            this.closeMenu('capture');
        }
        entry.menu.hidden = true;
        entry.trigger.setAttribute('aria-expanded', 'false');
        if (this.lastOpenedSubmenu === name) this.lastOpenedSubmenu = null;
        if (focus) entry.trigger.focus();
    }

    toggleMenu(name) {
        if (this.isMenuOpen(name)) {
            this.closeMenu(name);
            return false;
        }
        return this.openMenu(name);
    }

    closeAllMenus() {
        this.closeMenu('presets');
        this.closeMenu('capture');
        this.closeMenu('more');
    }

    closeAfterAction(menuName = null) {
        if (!menuName) {
            this.closeMenu('more');
            return;
        }
        const nested = this.isNestedMenu(menuName);
        this.closeMenu(menuName);
        if (nested) this.closeMenu('more');
    }

    bindMenuEvents() {
        Object.entries(this.menuEntries).forEach(([name, entry]) => {
            if (!entry.trigger || !entry.menu) return;
            entry.trigger.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.toggleMenu(name);
            });
            entry.menu.addEventListener('click', (event) => event.stopPropagation());
        });

        document.addEventListener('click', (event) => {
            const insideComposerMenu = event.target.closest?.(
                '#tools-more-dropdown, #preset-dropdown, #capture-dropdown'
            );
            if (!insideComposerMenu) this.closeAllMenus();
        });

        document.addEventListener(
            'keydown',
            (event) => {
                if (event.key !== 'Escape') return;
                const submenu = this.lastOpenedSubmenu;
                if (submenu && this.isMenuOpen(submenu)) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.closeMenu(submenu, { focus: true });
                    return;
                }
                if (this.isMenuOpen('presets')) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.closeMenu('presets', { focus: true });
                    return;
                }
                if (this.isMenuOpen('capture')) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.closeMenu('capture', { focus: true });
                    return;
                }
                if (this.isMenuOpen('more')) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.closeMenu('more', { focus: true });
                }
            },
            true
        );

        window.addEventListener('resize', () => {
            Object.keys(this.menuEntries).forEach((name) => this.positionOpenMenu(name));
        });
    }

    bindResponsiveLayout() {
        const target = this.toolsContainer || this.primary;
        if (!target) return;

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.scheduleResponsiveLayout());
            this.resizeObserver.observe(target);
        } else {
            window.addEventListener('resize', () => this.scheduleResponsiveLayout());
        }

        this.scheduleResponsiveLayout(true);
    }

    scheduleResponsiveLayout(force = false) {
        if (!this.primary || !this.moreMenu) return;
        if (this.resizeFrame !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.resizeFrame);
        }

        const run = () => {
            this.resizeFrame = null;
            this.refreshResponsiveLayout(force);
        };

        if (typeof requestAnimationFrame === 'function') {
            this.resizeFrame = requestAnimationFrame(run);
        } else {
            run();
        }
    }

    getResponsiveWidth() {
        const target = this.toolsContainer || this.primary;
        const rectWidth = target?.getBoundingClientRect?.().width || 0;
        return Math.round(rectWidth || target?.clientWidth || 0);
    }

    isPrimaryOverflowing() {
        const width =
            this.primary?.clientWidth || this.primary?.getBoundingClientRect?.().width || 0;
        if (width <= 0) return false;
        return this.primary.scrollWidth > width + 1;
    }

    getResponsivePriority(id) {
        if (id === 'presets' && this.getSelectedPreset()) return 90;
        return RESPONSIVE_TOOL_PRIORITY[id] ?? 0;
    }

    getResponsiveCandidates() {
        const positions = new Map(this.layout.primary.map((id, index) => [id, index]));
        return this.layout.primary
            .filter((id) => id !== 'page')
            .sort((left, right) => {
                const priorityDelta =
                    this.getResponsivePriority(left) - this.getResponsivePriority(right);
                if (priorityDelta !== 0) return priorityDelta;
                return (positions.get(right) ?? 0) - (positions.get(left) ?? 0);
            });
    }

    restoreConfiguredLayout() {
        this.responsiveOverflow.clear();
        this.layout.primary.forEach((id) => this.placeTool(id, 'primary'));
        this.layout.more.forEach((id) => this.placeTool(id, 'more'));
        if (this.editToolbarDivider) this.moreMenu.appendChild(this.editToolbarDivider);
        if (this.editToolbarButton) this.moreMenu.appendChild(this.editToolbarButton);
        this.updatePresetLabel();
    }

    refreshResponsiveLayout(force = false) {
        if (!this.primary || !this.moreMenu) return;
        const width = this.getResponsiveWidth();
        if (!force && width > 0 && Math.abs(width - this.lastResponsiveWidth) < 1) return;
        this.lastResponsiveWidth = width;

        this.restoreConfiguredLayout();
        if (width <= 0) return;

        for (const id of this.getResponsiveCandidates()) {
            if (!this.isPrimaryOverflowing()) break;
            this.responsiveOverflow.add(id);
            this.placeTool(id, 'more', { responsive: true });
        }

        this.updatePresetLabel();
        this.toolsContainer?.classList.toggle(
            'has-responsive-overflow',
            this.responsiveOverflow.size > 0
        );
        this.primary.dataset.responsiveOverflow = [...this.responsiveOverflow].join(',');
    }

    updatePresetLabel() {
        if (!this.presetLabel || !this.presetTrigger) return;
        const preset = this.getSelectedPreset();
        const base = t('systemPromptPresets');
        const inPrimary = this.presetTrigger.dataset.placement !== 'more';
        this.presetLabel.textContent = preset
            ? inPrimary
                ? preset.name
                : `${base}: ${preset.name}`
            : base;
        this.presetTrigger.classList.toggle('active', Boolean(preset));
        this.presetTrigger.setAttribute('aria-pressed', preset ? 'true' : 'false');
        this.presetTrigger.title = preset
            ? `${t('activeSystemPromptPreset')}: ${preset.name}`
            : t('systemPromptPresetsTooltip');
    }

    renderPresetMenu() {
        if (!this.presetMenu) return;
        this.presetMenu.replaceChildren();

        const none = createButton(
            `${this.selectedPresetId ? '' : '✓ '}${t('noSystemPromptPreset')}`,
            'tools-menu-item preset-choice'
        );
        none.setAttribute('role', 'menuitemradio');
        none.setAttribute('aria-checked', this.selectedPresetId ? 'false' : 'true');
        none.addEventListener('click', () => this.selectPreset(null));
        this.presetMenu.appendChild(none);

        this.presets.forEach((preset) => {
            const button = createButton(
                `${preset.id === this.selectedPresetId ? '✓ ' : ''}${preset.name}`,
                'tools-menu-item preset-choice'
            );
            button.setAttribute('role', 'menuitemradio');
            button.setAttribute(
                'aria-checked',
                preset.id === this.selectedPresetId ? 'true' : 'false'
            );
            button.title = preset.content;
            button.addEventListener('click', () => this.selectPreset(preset.id));
            this.presetMenu.appendChild(button);
        });

        const divider = document.createElement('div');
        divider.className = 'tools-menu-divider';
        divider.setAttribute('aria-hidden', 'true');
        this.presetMenu.appendChild(divider);

        const add = createButton(t('newSystemPromptPreset'), 'tools-menu-item');
        add.addEventListener('click', () => {
            this.closeAfterAction('presets');
            this.openPresetEditor();
        });
        const manage = createButton(t('manageSystemPromptPresets'), 'tools-menu-item');
        manage.addEventListener('click', () => {
            this.closeAfterAction('presets');
            this.openPresetManager();
        });
        this.presetMenu.append(add, manage);
    }

    selectPreset(id) {
        this.closeAfterAction('presets');
        this.app.setActiveSystemPromptPreset?.(id);
    }

    bindToolbarEditor() {
        this.editToolbarButton?.addEventListener('click', () => {
            this.closeAllMenus();
            this.openToolbarEditor();
        });
    }

    openToolbarEditor() {
        const draft = normalizeComposerToolLayout(this.layout);
        const captureState = getComposerCaptureActionState(draft);
        draft.captureActionOrder = [...captureState.order];
        draft.captureActions = [...captureState.enabled];

        const overlay = document.createElement('div');
        overlay.className = 'composer-editor-overlay';
        overlay.innerHTML = `
            <section class="composer-editor-panel" role="dialog" aria-modal="true" aria-label="${t('editToolbar')}">
                <header><h3>${t('editToolbar')}</h3></header>
                <p>${t('editToolbarHint')}</p>
                <div class="composer-editor-columns">
                    <div><h4>${t('primaryToolbar')}</h4><div class="composer-tool-dropzone" data-zone="primary"></div></div>
                    <div><h4>${t('moreToolbar')}</h4><div class="composer-tool-dropzone" data-zone="more"></div></div>
                </div>
                <footer>
                    <button type="button" class="btn-secondary" data-action="cancel">${t('cancelEdit')}</button>
                    <button type="button" class="btn-primary" data-action="save">${t('saveChanges')}</button>
                </footer>
            </section>`;
        document.body.appendChild(overlay);

        const moveCaptureAction = (id, delta) => {
            const index = draft.captureActionOrder.indexOf(id);
            const nextIndex = index + delta;
            if (index < 0 || nextIndex < 0 || nextIndex >= draft.captureActionOrder.length) {
                return;
            }
            [draft.captureActionOrder[index], draft.captureActionOrder[nextIndex]] = [
                draft.captureActionOrder[nextIndex],
                draft.captureActionOrder[index],
            ];
            render();
        };

        const renderCaptureChildren = (item) => {
            const section = document.createElement('div');
            section.className = 'composer-tool-group-children';
            const heading = document.createElement('div');
            heading.className = 'composer-tool-group-heading';
            heading.textContent = t('captureSubactions');
            section.appendChild(heading);

            draft.captureActionOrder.forEach((id, index) => {
                const definition = getComposerCaptureActionDefinition(id);
                const source = this.captureActionNodes.get(id);
                if (!definition || !source) return;
                const row = document.createElement('div');
                row.className = 'composer-tool-child-row';
                row.dataset.captureActionId = id;

                const label = document.createElement('label');
                label.className = 'composer-tool-child-toggle';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = draft.captureActions.includes(id);
                checkbox.disabled = source.disabled;
                checkbox.addEventListener('change', () => {
                    draft.captureActions = checkbox.checked
                        ? [...new Set([...draft.captureActions, id])]
                        : draft.captureActions.filter((entry) => entry !== id);
                });
                const icon = cloneToolIcon(source);
                label.appendChild(checkbox);
                if (icon) label.appendChild(icon);
                const text = document.createElement('span');
                text.textContent = t(definition.labelKey);
                label.appendChild(text);

                const actions = document.createElement('span');
                actions.className = 'composer-tool-child-order';
                const up = createButton('↑', 'composer-tool-child-move');
                up.title = t('moveToolUp');
                up.setAttribute('aria-label', `${t('moveToolUp')}: ${t(definition.labelKey)}`);
                up.disabled = index === 0;
                up.addEventListener('click', () => moveCaptureAction(id, -1));
                const down = createButton('↓', 'composer-tool-child-move');
                down.title = t('moveToolDown');
                down.setAttribute('aria-label', `${t('moveToolDown')}: ${t(definition.labelKey)}`);
                down.disabled = index === draft.captureActionOrder.length - 1;
                down.addEventListener('click', () => moveCaptureAction(id, 1));
                actions.append(up, down);
                row.append(label, actions);
                section.appendChild(row);
            });
            item.appendChild(section);
        };

        const createToolItem = (id) => {
            const definition = getComposerToolDefinition(id);
            const source = this.getToolTrigger(id);
            if (!definition || !source) return null;
            const item = document.createElement('div');
            item.className = 'composer-tool-drag-item';
            item.draggable = true;
            item.dataset.toolId = id;
            if (definition.kind === 'group') item.classList.add('composer-tool-group-item');
            if (source.disabled) item.classList.add('is-unavailable');

            const header = document.createElement('div');
            header.className = 'composer-tool-drag-header';
            const handle = document.createElement('span');
            handle.className = 'composer-tool-drag-handle';
            handle.textContent = '⋮⋮';
            handle.setAttribute('aria-hidden', 'true');
            const icon = cloneToolIcon(source);
            const label = document.createElement('span');
            label.className = 'composer-tool-drag-label';
            label.textContent = t(definition.labelKey);
            header.appendChild(handle);
            if (icon) header.appendChild(icon);
            header.appendChild(label);
            if (definition.kind === 'group') {
                const badge = document.createElement('span');
                badge.className = 'composer-tool-group-badge';
                badge.textContent = t('toolGroup');
                header.appendChild(badge);
            }
            item.appendChild(header);
            if (definition.kind === 'group') renderCaptureChildren(item);

            item.addEventListener('dragstart', (event) => {
                if (event.target.closest?.('.composer-tool-group-children')) {
                    event.preventDefault();
                    return;
                }
                event.dataTransfer.setData('text/plain', id);
                event.dataTransfer.effectAllowed = 'move';
            });
            return item;
        };

        const renderZone = (zone) => {
            const container = overlay.querySelector(`[data-zone="${zone}"]`);
            container.replaceChildren();
            draft[zone].forEach((id) => {
                const item = createToolItem(id);
                if (item) container.appendChild(item);
            });
        };
        const render = () => {
            renderZone('primary');
            renderZone('more');
        };

        overlay.querySelectorAll('.composer-tool-dropzone').forEach((zone) => {
            zone.addEventListener('dragover', (event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
            });
            zone.addEventListener('drop', (event) => {
                event.preventDefault();
                const id = event.dataTransfer.getData('text/plain');
                if (!getComposerToolDefinition(id)) return;
                draft.primary = draft.primary.filter((toolId) => toolId !== id);
                draft.more = draft.more.filter((toolId) => toolId !== id);
                const target = zone.dataset.zone;
                const before = event.target.closest?.('.composer-tool-drag-item');
                const list = draft[target];
                const beforeIndex = before ? list.indexOf(before.dataset.toolId) : -1;
                if (beforeIndex >= 0) list.splice(beforeIndex, 0, id);
                else list.push(id);
                render();
            });
        });
        render();

        const close = () => overlay.remove();
        overlay.querySelector('[data-action="cancel"]').addEventListener('click', close);
        overlay.querySelector('[data-action="save"]').addEventListener('click', () => {
            this.app.saveComposerToolLayout?.(draft);
            close();
        });
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) close();
        });
    }
    openPresetManager() {
        const overlay = document.createElement('div');
        overlay.className = 'composer-editor-overlay';
        overlay.innerHTML = `
            <section class="composer-editor-panel preset-manager-panel" role="dialog" aria-modal="true" aria-label="${t('manageSystemPromptPresets')}">
                <header><h3>${t('manageSystemPromptPresets')}</h3></header>
                <div class="preset-manager-list"></div>
                <footer>
                    <button type="button" class="btn-secondary" data-action="close">${t('cancelEdit')}</button>
                    <button type="button" class="btn-primary" data-action="add">${t('newSystemPromptPreset')}</button>
                </footer>
            </section>`;
        document.body.appendChild(overlay);
        const list = overlay.querySelector('.preset-manager-list');
        const render = () => {
            list.replaceChildren();
            if (this.presets.length === 0) {
                const empty = document.createElement('p');
                empty.className = 'preset-manager-empty';
                empty.textContent = t('noSavedSystemPromptPresets');
                list.appendChild(empty);
                return;
            }
            this.presets.forEach((preset) => {
                const row = document.createElement('div');
                row.className = 'preset-manager-row';
                const text = document.createElement('div');
                text.innerHTML = `<strong></strong><span></span>`;
                text.querySelector('strong').textContent = preset.name;
                text.querySelector('span').textContent = preset.content;
                const actions = document.createElement('div');
                const edit = createButton(t('editSystemPromptPreset'), 'btn-secondary');
                const remove = createButton(t('deleteSystemPromptPreset'), 'btn-secondary danger');
                edit.addEventListener('click', () => this.openPresetEditor(preset, render));
                remove.addEventListener('click', () => {
                    if (!window.confirm(t('deleteSystemPromptPresetConfirm'))) return;
                    this.app.saveSystemPromptPresets?.(
                        this.presets.filter((entry) => entry.id !== preset.id)
                    );
                    render();
                });
                actions.append(edit, remove);
                row.append(text, actions);
                list.appendChild(row);
            });
        };
        render();
        const close = () => overlay.remove();
        overlay.querySelector('[data-action="close"]').addEventListener('click', close);
        overlay
            .querySelector('[data-action="add"]')
            .addEventListener('click', () => this.openPresetEditor(null, render));
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) close();
        });
    }

    openPresetEditor(existing = null, afterSave = null) {
        const overlay = document.createElement('div');
        overlay.className = 'composer-editor-overlay preset-editor-overlay';
        overlay.innerHTML = `
            <section class="composer-editor-panel preset-editor-panel" role="dialog" aria-modal="true" aria-label="${existing ? t('editSystemPromptPreset') : t('newSystemPromptPreset')}">
                <header><h3>${existing ? t('editSystemPromptPreset') : t('newSystemPromptPreset')}</h3></header>
                <label>${t('systemPromptPresetName')}<input type="text" maxlength="80"></label>
                <label>${t('systemPromptPresetContent')}<textarea rows="10" maxlength="30000"></textarea></label>
                <div class="preset-editor-error" role="alert"></div>
                <footer>
                    <button type="button" class="btn-secondary" data-action="cancel">${t('cancelEdit')}</button>
                    <button type="button" class="btn-primary" data-action="save">${t('saveChanges')}</button>
                </footer>
            </section>`;
        document.body.appendChild(overlay);
        const name = overlay.querySelector('input');
        const content = overlay.querySelector('textarea');
        const error = overlay.querySelector('.preset-editor-error');
        name.value = existing?.name || '';
        content.value = existing?.content || '';
        name.focus();
        const close = () => overlay.remove();
        overlay.querySelector('[data-action="cancel"]').addEventListener('click', close);
        overlay.querySelector('[data-action="save"]').addEventListener('click', () => {
            const nextName = name.value.trim();
            const nextContent = content.value.trim();
            if (!nextName || !nextContent) {
                error.textContent = t('systemPromptPresetRequired');
                return;
            }
            const next = existing
                ? this.presets.map((preset) =>
                      preset.id === existing.id
                          ? {
                                ...preset,
                                name: nextName,
                                content: nextContent,
                                updatedAt: Date.now(),
                            }
                          : preset
                  )
                : [...this.presets, createSystemPromptPreset(nextName, nextContent)];
            this.app.saveSystemPromptPresets?.(next);
            close();
            afterSave?.();
        });
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) close();
        });
    }
}

export function bindComposerTools(app, ui) {
    const controller = new ComposerToolsController(app, ui);
    ui.composerTools = controller;
    return controller;
}
