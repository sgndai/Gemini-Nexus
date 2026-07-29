import { TemplateIcons } from './templates/icons.js';
import { t } from '../core/i18n.js';

const pickerControllers = new WeakMap();

export function abbreviateModelName(modelName) {
    return String(modelName || '')
        .replace(/^Gemini\s+/i, '')
        .replace(/\s+Preview\b/i, '')
        .replace(/\s+Latest\b/i, '')
        .trim();
}

const MODEL_PICKER_WIDE_BREAKPOINT = 720;

function isWideLayout() {
    return window.innerWidth >= MODEL_PICKER_WIDE_BREAKPOINT;
}

function getPickerElements(select) {
    const wrapper = select?.closest?.('.model-select-wrapper');
    if (!wrapper) return null;

    const trigger = wrapper.querySelector('#model-picker-trigger');
    const current = wrapper.querySelector('.model-picker-current');
    const currentModel = wrapper.querySelector('.model-picker-current-model');
    const currentProvider = wrapper.querySelector('.model-picker-current-provider');
    const menu = wrapper.querySelector('#model-picker-menu');
    const providerList = wrapper.querySelector('#model-picker-provider-list');
    const providerTitle = wrapper.querySelector('#model-picker-provider-title');
    const modelList = wrapper.querySelector('#model-picker-listbox');
    const backButton = wrapper.querySelector('#model-picker-back');

    if (
        !trigger ||
        !current ||
        !currentModel ||
        !currentProvider ||
        !menu ||
        !providerList ||
        !providerTitle ||
        !modelList ||
        !backButton
    ) {
        return null;
    }

    return {
        wrapper,
        trigger,
        current,
        currentModel,
        currentProvider,
        menu,
        providerList,
        providerTitle,
        modelList,
        backButton,
    };
}

function getSelectedIndex(select) {
    if (!select) return -1;
    if (select.selectedIndex >= 0) return select.selectedIndex;
    if (select.options.length === 0) return -1;

    select.selectedIndex = 0;
    return 0;
}

function getProviderGroups(select) {
    const groups = [];
    const groupMap = new Map();

    [...select.options].forEach((option, nativeIndex) => {
        const provider = option.dataset.provider || '';
        if (!provider) return;

        let group = groupMap.get(provider);
        if (!group) {
            group = {
                provider,
                label: option.dataset.providerLabel || provider,
                options: [],
            };
            groupMap.set(provider, group);
            groups.push(group);
        }
        group.options.push({ option, nativeIndex });
    });

    return groups;
}

function buildProviderRow(controller, group, index) {
    const selectedOption = controller.select.selectedOptions?.[0];
    const selectedProvider = selectedOption?.dataset?.provider || '';
    const isSelected = group.provider === selectedProvider;
    const isActive = index === controller.activeProviderIndex;

    const row = document.createElement('button');
    row.type = 'button';
    row.id = `model-picker-provider-${index}`;
    row.className = [
        'model-picker-provider-option',
        isSelected ? 'is-selected' : '',
        isActive ? 'is-active' : '',
    ]
        .filter(Boolean)
        .join(' ');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    row.dataset.provider = group.provider;

    const label = document.createElement('span');
    label.className = 'model-picker-provider-label';
    label.textContent = group.label;
    label.title = group.label;

    const count = document.createElement('span');
    count.className = 'model-picker-provider-count';
    count.textContent = String(group.options.length);

    row.append(label, count);
    if (isSelected) {
        const check = document.createElement('span');
        check.className = 'model-picker-provider-check';
        check.innerHTML = TemplateIcons.CHECK;
        row.appendChild(check);
    }

    row.addEventListener('click', (clickEvent) => {
        clickEvent.stopPropagation();
        controller.openProvider(group.provider);
    });
    return row;
}

function buildModelRow(controller, entry, index) {
    const { option, nativeIndex } = entry;
    const isSelected = nativeIndex === controller.select.selectedIndex;
    const isActive = index === controller.activeModelIndex;

    const row = document.createElement('button');
    row.type = 'button';
    row.id = `model-picker-model-${nativeIndex}`;
    row.className = [
        'model-picker-option',
        isSelected ? 'is-selected' : '',
        isActive ? 'is-active' : '',
    ]
        .filter(Boolean)
        .join(' ');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    row.dataset.modelIndex = String(nativeIndex);

    const copy = document.createElement('span');
    copy.className = 'model-picker-option-copy';

    const name = document.createElement('span');
    name.className = 'model-picker-option-name';
    name.textContent = option.dataset.modelLabel || option.text;
    name.title = name.textContent;

    copy.appendChild(name);

    const modelId = option.dataset.model || option.value;
    if (modelId && modelId !== name.textContent) {
        const id = document.createElement('span');
        id.className = 'model-picker-option-id';
        id.textContent = modelId;
        id.title = modelId;
        copy.appendChild(id);
    }

    row.appendChild(copy);

    if (isSelected) {
        const check = document.createElement('span');
        check.className = 'model-picker-check';
        check.innerHTML = TemplateIcons.CHECK;
        row.appendChild(check);
    }

    row.addEventListener('click', (clickEvent) => {
        clickEvent.stopPropagation();
        controller.selectNativeIndex(nativeIndex);
    });
    return row;
}

function createModelPickerController(select, elements) {
    const controller = {
        select,
        ...elements,
        groups: [],
        activeProvider: '',
        activeProviderIndex: 0,
        activeModelIndex: 0,
        focusArea: 'providers',
        view: 'providers',
        isOpen: false,

        getActiveGroup() {
            return (
                this.groups.find((group) => group.provider === this.activeProvider) ||
                this.groups[0] ||
                null
            );
        },

        syncState() {
            this.groups = getProviderGroups(select);
            const selectedIndex = getSelectedIndex(select);
            const selectedOption = selectedIndex >= 0 ? select.options[selectedIndex] : null;
            const selectedProvider = selectedOption?.dataset?.provider || '';

            if (!this.groups.some((group) => group.provider === this.activeProvider)) {
                this.activeProvider = selectedProvider || this.groups[0]?.provider || '';
            }

            this.activeProviderIndex = Math.max(
                0,
                this.groups.findIndex((group) => group.provider === this.activeProvider)
            );

            const activeGroup = this.getActiveGroup();
            const selectedModelIndex = activeGroup?.options.findIndex(
                (entry) => entry.nativeIndex === selectedIndex
            );
            if (selectedModelIndex >= 0) {
                this.activeModelIndex = selectedModelIndex;
            } else if (
                !activeGroup ||
                this.activeModelIndex < 0 ||
                this.activeModelIndex >= activeGroup.options.length
            ) {
                this.activeModelIndex = 0;
            }

            const selectedLabel = selectedOption?.dataset?.modelLabel || selectedOption?.text || '';
            const providerLabel =
                selectedOption?.dataset?.providerLabel || selectedOption?.dataset?.provider || '';
            this.currentModel.textContent = selectedLabel;
            this.currentProvider.textContent = providerLabel;
            this.current.title = [selectedLabel, providerLabel].filter(Boolean).join(' · ');
            this.trigger.title = this.current.title || t('modelSelectTooltip');
            this.backButton.title = t('backToModelProviders');
            this.backButton.setAttribute('aria-label', t('backToModelProviders'));
            this.trigger.disabled = select.disabled || select.options.length === 0;
        },

        renderProviders() {
            const fragment = document.createDocumentFragment();
            this.groups.forEach((group, index) => {
                fragment.appendChild(buildProviderRow(this, group, index));
            });
            this.providerList.replaceChildren(fragment);
        },

        renderModels() {
            const group = this.getActiveGroup();
            this.providerTitle.textContent = group?.label || '';
            this.providerTitle.title = group?.label || '';

            const fragment = document.createDocumentFragment();
            (group?.options || []).forEach((entry, index) => {
                fragment.appendChild(buildModelRow(this, entry, index));
            });
            this.modelList.replaceChildren(fragment);
        },

        render() {
            const wideLayout = isWideLayout();
            this.wrapper.classList.toggle('model-picker-wide', wideLayout);
            this.menu.classList.toggle('is-wide', wideLayout);
            this.menu.dataset.view = this.view;
            this.renderProviders();
            this.renderModels();
            this.updateAria();
        },

        sync() {
            this.syncState();
            this.render();
        },

        updateAria() {
            this.trigger.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
            if (!this.isOpen) {
                this.trigger.removeAttribute('aria-activedescendant');
                this.menu.hidden = true;
                return;
            }

            this.menu.hidden = false;
            const activeId =
                this.focusArea === 'providers'
                    ? `model-picker-provider-${this.activeProviderIndex}`
                    : `model-picker-model-${
                          this.getActiveGroup()?.options[this.activeModelIndex]?.nativeIndex ?? -1
                      }`;
            this.trigger.setAttribute('aria-activedescendant', activeId);
        },

        setOpen(isOpen) {
            this.isOpen = isOpen;
            if (isOpen) {
                this.syncState();
                const selectedProvider = select.selectedOptions?.[0]?.dataset?.provider || '';
                this.activeProvider = selectedProvider || this.groups[0]?.provider || '';
                this.activeProviderIndex = Math.max(
                    0,
                    this.groups.findIndex((group) => group.provider === this.activeProvider)
                );
                const activeGroup = this.getActiveGroup();
                const selectedIndex = getSelectedIndex(select);
                const selectedModelIndex = activeGroup?.options.findIndex(
                    (entry) => entry.nativeIndex === selectedIndex
                );
                this.activeModelIndex = selectedModelIndex >= 0 ? selectedModelIndex : 0;
                const goDirectlyToModels = this.groups.length <= 1;
                this.view = goDirectlyToModels ? 'models' : 'providers';
                this.focusArea = isWideLayout() || goDirectlyToModels ? 'models' : 'providers';
            }
            this.render();
        },

        toggle() {
            this.setOpen(!this.isOpen);
        },

        openProvider(provider) {
            const nextIndex = this.groups.findIndex((group) => group.provider === provider);
            if (nextIndex < 0) return;

            this.activeProvider = provider;
            this.activeProviderIndex = nextIndex;
            const selectedIndex = getSelectedIndex(select);
            const group = this.getActiveGroup();
            const selectedModelIndex = group?.options.findIndex(
                (entry) => entry.nativeIndex === selectedIndex
            );
            this.activeModelIndex = selectedModelIndex >= 0 ? selectedModelIndex : 0;
            this.view = 'models';
            this.focusArea = 'models';
            this.render();
        },

        showProviders() {
            this.view = 'providers';
            this.focusArea = 'providers';
            this.render();
        },

        moveActive(step) {
            if (this.focusArea === 'providers') {
                if (this.groups.length === 0) return;
                this.activeProviderIndex =
                    (this.activeProviderIndex + step + this.groups.length) % this.groups.length;
                this.activeProvider = this.groups[this.activeProviderIndex].provider;
                this.activeModelIndex = 0;
            } else {
                const models = this.getActiveGroup()?.options || [];
                if (models.length === 0) return;
                this.activeModelIndex =
                    (this.activeModelIndex + step + models.length) % models.length;
            }
            this.render();
        },

        jumpActive(toEnd) {
            if (this.focusArea === 'providers') {
                if (this.groups.length === 0) return;
                this.activeProviderIndex = toEnd ? this.groups.length - 1 : 0;
                this.activeProvider = this.groups[this.activeProviderIndex].provider;
                this.activeModelIndex = 0;
            } else {
                const models = this.getActiveGroup()?.options || [];
                if (models.length === 0) return;
                this.activeModelIndex = toEnd ? models.length - 1 : 0;
            }
            this.render();
        },

        selectNativeIndex(nativeIndex) {
            if (nativeIndex < 0 || nativeIndex >= select.options.length) return;
            select.selectedIndex = nativeIndex;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            this.setOpen(false);
        },

        activateCurrent() {
            if (this.focusArea === 'providers') {
                const provider = this.groups[this.activeProviderIndex]?.provider;
                if (provider) this.openProvider(provider);
                return;
            }
            const nativeIndex = this.getActiveGroup()?.options[this.activeModelIndex]?.nativeIndex;
            if (Number.isInteger(nativeIndex)) this.selectNativeIndex(nativeIndex);
        },

        handleKeyDown(keyboardEvent) {
            if (keyboardEvent.defaultPrevented) return;

            if (
                !this.isOpen &&
                ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(keyboardEvent.key)
            ) {
                keyboardEvent.preventDefault();
                this.setOpen(true);
                return;
            }

            if (!this.isOpen) return;

            if (keyboardEvent.key === 'ArrowDown') {
                keyboardEvent.preventDefault();
                this.moveActive(1);
                return;
            }
            if (keyboardEvent.key === 'ArrowUp') {
                keyboardEvent.preventDefault();
                this.moveActive(-1);
                return;
            }
            if (keyboardEvent.key === 'Home') {
                keyboardEvent.preventDefault();
                this.jumpActive(false);
                return;
            }
            if (keyboardEvent.key === 'End') {
                keyboardEvent.preventDefault();
                this.jumpActive(true);
                return;
            }
            if (keyboardEvent.key === 'ArrowRight' && this.focusArea === 'providers') {
                keyboardEvent.preventDefault();
                this.openProvider(this.groups[this.activeProviderIndex]?.provider);
                return;
            }
            if (keyboardEvent.key === 'ArrowLeft' && this.focusArea === 'models') {
                keyboardEvent.preventDefault();
                this.showProviders();
                return;
            }
            if (keyboardEvent.key === 'Enter' || keyboardEvent.key === ' ') {
                keyboardEvent.preventDefault();
                this.activateCurrent();
                return;
            }
            if (keyboardEvent.key === 'Escape') {
                keyboardEvent.preventDefault();
                keyboardEvent.stopPropagation();
                if (!isWideLayout() && this.view === 'models' && this.groups.length > 1) {
                    this.showProviders();
                } else {
                    this.setOpen(false);
                }
            }
        },
    };

    controller.trigger.addEventListener('click', () => controller.toggle());
    controller.backButton.addEventListener('click', (clickEvent) => {
        clickEvent.stopPropagation();
        controller.showProviders();
    });
    controller.wrapper.addEventListener('keydown', (keyboardEvent) => {
        if (keyboardEvent.target?.closest?.('#web-thinking-toggle')) return;
        controller.handleKeyDown(keyboardEvent);
    });
    select.addEventListener('change', () => controller.sync());
    document.addEventListener('click', (clickEvent) => {
        if (!controller.isOpen) return;
        const eventPath =
            typeof clickEvent.composedPath === 'function' ? clickEvent.composedPath() : [];
        if (
            eventPath.includes(controller.wrapper) ||
            controller.wrapper.contains(clickEvent.target)
        ) {
            return;
        }
        controller.setOpen(false);
    });
    window.addEventListener('resize', () => {
        const wasWide = controller.menu.classList.contains('is-wide');
        const wideLayout = isWideLayout();
        if (wasWide === wideLayout) return;

        if (!wideLayout && controller.groups.length > 1) {
            controller.view = 'providers';
            controller.focusArea = 'providers';
        } else if (wideLayout) {
            controller.focusArea = 'models';
        }
        controller.render();
    });

    return controller;
}

export function initModelPicker(select) {
    if (!select) return null;

    const existingController = pickerControllers.get(select);
    if (existingController) {
        existingController.sync();
        return existingController;
    }

    const elements = getPickerElements(select);
    if (!elements) return null;

    const controller = createModelPickerController(select, elements);
    pickerControllers.set(select, controller);
    controller.sync();
    return controller;
}

export function syncModelPicker(select) {
    if (!select) return false;

    const controller = pickerControllers.get(select) || initModelPicker(select);
    if (!controller) return false;

    controller.sync();
    return true;
}
