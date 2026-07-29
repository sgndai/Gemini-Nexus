import { ChatController } from './chat.js';
import { SidebarController } from './sidebar.js';
import { SettingsController } from './settings/index.js';
import { ViewerController } from './viewer.js';
import { TabSelectorController } from './tab_selector.js';
import { RequestPreviewController } from './request_preview.js';
import {
    createModelOptions,
    getDefaultChatRoute,
    resolveAvailableChatRoute,
} from './model_options.js';
import { resizeSelectToSelectedOption } from './model_select_width.js';
import { syncModelPicker } from './model_picker.js';
import { syncWebThinkingToggle } from './web_thinking_toggle.js';
import { t } from '../core/i18n.js';

export class UIController {
    constructor(elements) {
        this.layoutResizeFrame = null;
        this.checkLayout();

        this.chat = new ChatController(elements);

        this.sidebar = new SidebarController(elements, {
            onOverlayClick: () => this.settings.close(),
            onNavigateTurn: (messageIndex) => this.chat.scrollToSessionMessage(messageIndex),
        });

        this.settings = new SettingsController({
            onOpen: () => this.sidebar.close(),
            onSettingsChanged: (connectionSettings, meta = {}) => {
                const requestedRoute = this.getSelectedModelRoute();
                const selectedRoute = this.updateModelList(connectionSettings, requestedRoute);
                document.dispatchEvent(
                    new CustomEvent('gemini-model-options-changed', {
                        detail: { connectionSettings, meta, requestedRoute, selectedRoute },
                    })
                );
            },
        });

        this.viewer = new ViewerController();

        this.tabSelector = new TabSelectorController();
        this.requestPreview = new RequestPreviewController();

        this.inputFn = this.chat.inputFn;
        this.historyDiv = this.chat.historyDiv;
        this.sendBtn = this.chat.sendBtn;
        this.modelSelect = elements.modelSelect;
        this.webThinkingToggle = document.getElementById('web-thinking-toggle');
        this.tabSwitcherBtn = document.getElementById('tab-switcher-btn');
        window.addEventListener('resize', () => this.scheduleLayoutCheck());
        document.addEventListener('gemini-language-changed', () =>
            this.updateWebThinkingToggle(this.settings.connectionData)
        );
        this.updateWebThinkingToggle(this.settings.connectionData);
    }

    checkLayout() {
        // Threshold for Wide Mode (e.g. Full Page Tab or large side panel)
        const isWide = window.innerWidth > 800;
        const wasWide = document.body.classList.contains('layout-wide');
        if (isWide) {
            document.body.classList.add('layout-wide');
        } else {
            document.body.classList.remove('layout-wide');
        }

        if (this.sidebar && wasWide !== isWide) {
            this.sidebar.handleLayoutModeChange(isWide);
        }
    }

    setHostContext(context = {}) {
        document.body.classList.toggle('host-tab', context.isTab === true);
    }

    setPageContextAvailable(isAvailable) {
        const available = isAvailable === true;
        document.body.classList.toggle('has-page-context', available);

        // Always visible so the tool is discoverable; disabled when no webpage is bound.
        const pageContextBtn = document.getElementById('page-context-btn');
        if (pageContextBtn) {
            pageContextBtn.disabled = !available;
            if (available) {
                pageContextBtn.dataset.i18nTitle = 'pageContextTooltip';
                pageContextBtn.title = t('pageContextTooltip');
            } else {
                pageContextBtn.dataset.i18nTitle = 'pageContextUnavailableTooltip';
                pageContextBtn.title = t('pageContextUnavailableTooltip');
                // Visual off when the control cannot be toggled.
                pageContextBtn.classList.remove('active');
                pageContextBtn.setAttribute('aria-pressed', 'false');
            }
        }
    }

    scheduleLayoutCheck() {
        if (this.layoutResizeFrame !== null) return;

        this.layoutResizeFrame = window.requestAnimationFrame(() => {
            this.layoutResizeFrame = null;
            this.checkLayout();
        });
    }

    getSelectedModelRoute() {
        const selectedOption = this.modelSelect?.selectedOptions?.[0];
        const provider = selectedOption?.dataset?.provider || '';
        const model = selectedOption?.dataset?.model || selectedOption?.value || '';
        return provider && model ? { provider, model } : null;
    }

    updateModelList(settings, requestedRoute = null) {
        if (!this.modelSelect) return null;

        const previousRoute = this.getSelectedModelRoute();
        const requested = requestedRoute || previousRoute || getDefaultChatRoute(settings);
        const targetRoute = resolveAvailableChatRoute(settings, requested);
        const options = createModelOptions(settings);
        this.modelSelect.innerHTML = '';

        options.forEach((option) => {
            const optionElement = document.createElement('option');
            optionElement.value = option.model;
            optionElement.textContent = option.label;
            optionElement.dataset.provider = option.provider;
            optionElement.dataset.model = option.model;
            optionElement.dataset.providerLabel = option.providerLabel;
            optionElement.dataset.modelLabel = option.label;
            this.modelSelect.appendChild(optionElement);
        });

        const selectedIndex = options.findIndex(
            (option) =>
                option.provider === targetRoute?.provider && option.model === targetRoute?.model
        );
        this.modelSelect.selectedIndex =
            selectedIndex >= 0 ? selectedIndex : options.length > 0 ? 0 : -1;

        this.resizeModelSelect();
        const selectedRoute = this.getSelectedModelRoute();
        this.updateWebThinkingToggle(settings, selectedRoute);
        return selectedRoute;
    }

    resizeModelSelect() {
        resizeSelectToSelectedOption(this.modelSelect);
        syncModelPicker(this.modelSelect);
    }

    updateWebThinkingToggle(
        settings = this.settings?.connectionData || {},
        route = this.getSelectedModelRoute()
    ) {
        const provider = route?.provider || settings.provider;
        const model = route?.model || this.modelSelect?.value;
        syncWebThinkingToggle(this.webThinkingToggle, { ...settings, provider }, model);
    }

    updateStatus(text) {
        this.chat.updateStatus(text);
    }
    showAttachmentFeedback(text, options) {
        this.chat.showAttachmentFeedback(text, options);
    }
    clearAttachmentFeedback() {
        this.chat.clearAttachmentFeedback();
    }
    setPageContextStatus(text, diagnostics) {
        this.chat.setPageContextStatus(text, diagnostics);
    }
    clearPageContextStatus() {
        this.chat.clearPageContextStatus();
    }
    setPageContextSelectionCallbacks(callbacks) {
        this.chat.setPageContextSelectionCallbacks(callbacks);
    }
    openPageContextDiagnostics() {
        return this.chat.openPageContextDiagnostics();
    }
    setRequestPreviewCallbacks(callbacks) {
        this.requestPreview.setCallbacks(callbacks);
    }
    openRequestPreview() {
        return this.requestPreview.open();
    }
    handleRequestPreviewResult(payload) {
        this.requestPreview.handleResult(payload);
    }
    clearChatHistory() {
        this.chat.clear();
    }
    getChatScrollState() {
        return this.chat.getScrollState();
    }
    restoreChatScrollState(state) {
        this.chat.restoreScrollState(state);
    }
    followStreamingContent() {
        this.chat.followStreamingContent();
    }
    scrollToBottom(options) {
        this.chat.scrollToBottom(options);
    }
    resetInput() {
        this.chat.resetInput();
    }
    setLoading(isLoading) {
        this.chat.setLoading(isLoading);
    }

    renderHistoryList(sessions, groups, currentId, callbacks, renderState) {
        this.sidebar.renderList(sessions, groups, currentId, callbacks, renderState);
    }

    renderConversationOutline(session, renderState) {
        this.sidebar.renderConversationOutline(session, renderState);
    }

    updateShortcuts(payload) {
        this.settings.updateShortcuts(payload);
    }
    updateTheme(theme) {
        this.settings.updateTheme(theme);
    }
    updateLanguage(lang) {
        this.settings.updateLanguage(lang);
    }

    openTabSelector(tabs, onSelect, lockedTabId) {
        this.tabSelector.open(tabs, onSelect, lockedTabId);
    }

    setBrowserControlVisible(show) {
        if (this.tabSelector) {
            this.tabSelector.setControlVisible(show);
        }
        if (this.tabSwitcherBtn) {
            this.tabSwitcherBtn.hidden = true;
        }
    }

    updateBrowserControlState(state) {
        if (this.tabSelector) this.tabSelector.updateControlState(state);
    }

    setBrowserControlCallbacks(callbacks) {
        if (this.tabSelector) this.tabSelector.setControlCallbacks(callbacks);
    }
}
