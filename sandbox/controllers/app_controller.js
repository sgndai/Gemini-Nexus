import { MessageHandler } from './message_handler.js';
import { SessionFlowController } from './session_flow.js';
import { PromptController } from './prompt.js';
import { t } from '../core/i18n.js';
import {
    saveComposerToolLayoutToStorage,
    saveContextSettingsToStorage,
    savePageContextSelectionPreferencesToStorage,
    saveSessionsToStorage,
    saveSystemPromptPresetsToStorage,
    sendToBackground,
} from '../../shared/messaging/index.js';
import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    DEFAULT_PROVIDER,
    DEFAULT_SIDE_PANEL_SCOPE,
    DEFAULT_STORED_GEMINI_MODEL,
    normalizeContextRecentTurns,
} from '../../shared/config/constants.js';
import {
    getNextWebThinkingLevel,
    normalizeWebThinkingLevelForModel,
} from '../../shared/models/web_thinking.js';
import { isDedicatedApiProvider } from '../../shared/settings/dedicated_providers.js';
import {
    getDefaultChatRoute as getDefaultModelRoute,
    getProviderLabel,
} from '../ui/model_options.js';
import { formatLiveArtifactFollowupPrompt } from '../core/live_artifacts.js';
import { normalizeComposerToolLayout } from '../../shared/settings/composer_tools.js';
import {
    getSystemPromptPresetById,
    normalizeSystemPromptPresets,
} from '../../shared/settings/system_prompt_presets.js';
import {
    PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS,
    getPageContextAdapterForUrl,
    getRememberedPageContextSelection,
    normalizePageContextSelectionPreferences,
    updatePageContextSelectionPreference,
} from '../../shared/settings/page_context.js';

export class AppController {
    constructor(sessionManager, uiController, imageManager) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.imageManager = imageManager;

        this.captureMode = 'snip';
        this.isGenerating = false;
        this.generatingSessionId = null;
        this.generatingRequestId = null;
        this.generatingTabId = null;
        this.pageContextActive = false;
        this.lastPageContextDiagnostics = null;
        this.pageContextSelection = null;
        this.pageContextUnits = [];
        this.pageContextSnapshotKey = null;
        this.pageContextSourceStatusText = '';
        this.pageContextCharacterCount = 0;
        this.pageContextSelectionPreferences = normalizePageContextSelectionPreferences();
        this.contextSettings = {
            mode: DEFAULT_CONTEXT_MODE,
            recentTurns: DEFAULT_CONTEXT_RECENT_TURNS,
        };
        this.browserControlActive = false;
        this.liveArtifactsEnabled = false;
        this.sidePanelScope = DEFAULT_SIDE_PANEL_SCOPE;
        this.currentTabId = null;
        this.currentTabUrl = '';
        this.currentTabTitle = '';
        this.boundSessionId = null;
        this.hostIsTab = false;
        this.sessionsRestored = false;
        this.systemPromptPresets = [];
        this.draftSystemPromptPresetId = null;
        this.draftChatRoute = null;
        this.composerToolLayout = normalizeComposerToolLayout(null);

        // Sidebar Restore Behavior: 'auto', 'restore', 'new'
        this.sidebarRestoreBehavior = 'auto';

        this.messageHandler = new MessageHandler(sessionManager, uiController, imageManager, this);

        this.sessionFlow = new SessionFlowController(sessionManager, uiController, this);
        this.prompt = new PromptController(sessionManager, uiController, imageManager, this);

        document.addEventListener('gemini-model-options-changed', (event) => {
            this.handleModelOptionsChanged(event.detail || {});
        });

        if (this.ui.setBrowserControlCallbacks) {
            this.ui.setBrowserControlCallbacks({
                onChoose: () => this.handleTabSwitcher(),
                onStop: () => this.toggleBrowserControl(false),
            });
        }
        this.ui.chat?.setAdditionalSendableCheck?.(
            () => this.pageContextActive && Boolean(this.getActiveSystemPromptPreset())
        );
        this.ui.setPageContextSelectionCallbacks?.({
            onApply: (selection, memorySettings) => {
                this.applyConversationMemorySettings(memorySettings);
                this.applyPageContextSelection(selection);
            },
            onRefresh: (selection, memorySettings) => {
                this.applyConversationMemorySettings(memorySettings);
                this.refreshPageContext(selection);
            },
            onMemoryApply: (memorySettings) => this.applyConversationMemorySettings(memorySettings),
            onDisable: () => this.togglePageContext(),
        });
        this.ui.setRequestPreviewCallbacks?.({
            onRequest: () => this.requestPromptPreview(),
            onSend: (options) => this.prompt.sendFromPreview(options),
            getFingerprint: () => this.prompt.getCurrentPreviewFingerprint(),
        });
    }

    invalidatePromptPreview() {
        document.dispatchEvent(new CustomEvent('gemini-request-preview-invalidated'));
    }

    async requestPromptPreview() {
        const pending = await this.prompt.createPromptPreviewRequest();
        sendToBackground(pending.payload);
        return pending;
    }

    openPromptPreview() {
        return this.ui.openRequestPreview?.();
    }

    getActiveSystemPromptPresetId() {
        const session = this.sessionManager.getCurrentSession();
        return session?.systemPromptPresetId || this.draftSystemPromptPresetId || null;
    }

    getActiveSystemPromptPreset() {
        return getSystemPromptPresetById(
            this.systemPromptPresets,
            this.getActiveSystemPromptPresetId()
        );
    }

    getActiveSystemPromptText() {
        return this.getActiveSystemPromptPreset()?.content || '';
    }

    syncSystemPromptPresetUi() {
        this.ui.composerTools?.setSelectedPreset?.(this.getActiveSystemPromptPresetId());
        this.ui.chat?.syncSendEnabled?.();
    }

    setActiveSystemPromptPreset(id) {
        const normalizedId = getSystemPromptPresetById(this.systemPromptPresets, id)?.id || null;
        const session = this.sessionManager.getCurrentSession();
        if (session) {
            session.systemPromptPresetId = normalizedId;
            if (Array.isArray(session.messages) && session.messages.length > 0) {
                saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
                    type: 'updateSessionMetadata',
                    sessionId: session.id,
                    fields: ['systemPromptPresetId'],
                });
            }
        } else {
            this.draftSystemPromptPresetId = normalizedId;
        }
        this.syncSystemPromptPresetUi();
        this.invalidatePromptPreview();
    }

    applyDraftSystemPromptPresetToSession(session) {
        if (!session || !this.draftSystemPromptPresetId) return;
        session.systemPromptPresetId = this.draftSystemPromptPresetId;
    }

    saveSystemPromptPresets(presets) {
        const normalized = normalizeSystemPromptPresets(presets);
        const validIds = new Set(normalized.map((preset) => preset.id));
        let sessionsChanged = false;
        this.systemPromptPresets = normalized;
        this.sessionManager.sessions.forEach((session) => {
            if (session.systemPromptPresetId && !validIds.has(session.systemPromptPresetId)) {
                session.systemPromptPresetId = null;
                sessionsChanged = true;
            }
        });
        if (this.draftSystemPromptPresetId && !validIds.has(this.draftSystemPromptPresetId)) {
            this.draftSystemPromptPresetId = null;
        }
        saveSystemPromptPresetsToStorage(normalized);
        if (sessionsChanged) {
            saveSessionsToStorage(this.sessionManager.getPersistableSessions());
        }
        this.ui.composerTools?.setPresets?.(normalized);
        this.syncSystemPromptPresetUi();
        this.invalidatePromptPreview();
    }

    saveComposerToolLayout(layout) {
        this.composerToolLayout = normalizeComposerToolLayout(layout);
        this.ui.composerTools?.setLayout?.(this.composerToolLayout);
        saveComposerToolLayoutToStorage(this.composerToolLayout);
    }

    setCaptureMode(mode) {
        this.captureMode = mode;
    }

    normalizeConversationMemorySettings(settings = {}) {
        return {
            mode: settings?.mode === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE,
            recentTurns: normalizeContextRecentTurns(settings?.recentTurns),
        };
    }

    applyConversationMemorySettings(settings = null) {
        if (!settings || typeof settings !== 'object') return;
        const normalized = this.normalizeConversationMemorySettings(settings);
        const changed =
            normalized.mode !== this.contextSettings.mode ||
            normalized.recentTurns !== this.contextSettings.recentTurns;
        this.contextSettings = normalized;
        this.ui.settings?.updateContextSettings?.(normalized);
        if (changed) saveContextSettingsToStorage(normalized);
        this.refreshProviderAwareContextState({ invalidatePreview: changed });
    }

    getPageContextAdapterType() {
        return (
            getPageContextAdapterForUrl(this.currentTabUrl || '') ||
            this.lastPageContextDiagnostics?.adapter ||
            null
        );
    }

    getRememberedPageContextSelectionForCurrentPage() {
        return getRememberedPageContextSelection(
            this.pageContextSelectionPreferences,
            getPageContextAdapterForUrl(this.currentTabUrl || '')
        );
    }

    rememberPageContextSelection(adapter, selection) {
        if (!adapter || !selection) return;
        const next = updatePageContextSelectionPreference(
            this.pageContextSelectionPreferences,
            adapter,
            selection
        );
        this.pageContextSelectionPreferences = next;
        savePageContextSelectionPreferencesToStorage(next);
    }

    getConversationMemoryStatus(provider = this.getSelectedProvider()) {
        if (provider === 'web') return t('conversationMemoryWebStatus');

        const recentTurns = new Intl.NumberFormat().format(this.contextSettings.recentTurns);
        if (this.contextSettings.mode === 'recent') {
            return t('conversationMemoryRecentStatus').replace('{count}', recentTurns);
        }
        return t('conversationMemorySummaryStatus').replace('{count}', recentTurns);
    }

    getPageContextLongWarning() {
        if (this.pageContextCharacterCount <= PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS) return '';
        return t('pageContextLongSourceStatus')
            .replace('{count}', new Intl.NumberFormat().format(this.pageContextCharacterCount))
            .replace(
                '{limit}',
                new Intl.NumberFormat().format(PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS)
            );
    }

    buildProviderAwarePageContextDiagnostics(diagnostics = this.lastPageContextDiagnostics) {
        if (!diagnostics || typeof diagnostics !== 'object') return null;
        const provider = this.getSelectedProvider();
        const model = this.getSelectedModel();
        const session = this.sessionManager.getCurrentSession();
        const longWarning = this.getPageContextLongWarning();

        return {
            ...diagnostics,
            requestContext: {
                ...(diagnostics.requestContext || {}),
                provider,
                model,
                sessionId: session?.id || null,
                requestId: this.generatingRequestId || null,
                pageContextActive: this.pageContextActive === true,
            },
            conversationMemory: {
                ...this.contextSettings,
                provider,
                effective: provider !== 'web',
                status: this.getConversationMemoryStatus(provider),
            },
            sourceBudget: {
                ...(diagnostics.sourceBudget || {}),
                characterCount: this.pageContextCharacterCount,
                warningThreshold: PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS,
                isLong: Boolean(longWarning),
            },
        };
    }

    refreshPageContextStatus() {
        if (!this.pageContextActive || !this.pageContextSourceStatusText) return;
        const diagnostics = this.buildProviderAwarePageContextDiagnostics();
        this.lastPageContextDiagnostics = diagnostics;
        this.ui.settings?.updateRuntimeDiagnostics?.({ pageContext: diagnostics });
        this.ui.setPageContextStatus?.(this.pageContextSourceStatusText, diagnostics);
    }

    refreshProviderAwareContextState({ invalidatePreview = false } = {}) {
        this.refreshPageContextStatus();
        if (invalidatePreview) this.invalidatePromptPreview();
    }

    notifyLongPageContextBeforeSend() {
        const warning = this.getPageContextLongWarning();
        if (!warning) return;
        this.ui.showAttachmentFeedback?.(warning, {
            kind: 'warning',
            durationMs: 8000,
        });
    }

    togglePageContext() {
        this.pageContextActive = !this.pageContextActive;
        this.ui.chat.togglePageContext(this.pageContextActive);
        this.ui.chat?.syncSendEnabled?.();

        if (this.pageContextActive) {
            this.pageContextSelection =
                this.getRememberedPageContextSelectionForCurrentPage() || this.pageContextSelection;
            this._checkPageContent({ forceRefresh: true });
        } else {
            this.pageContextSourceStatusText = '';
            this.pageContextCharacterCount = 0;
            this.ui.clearPageContextStatus?.();
        }
        this.invalidatePromptPreview();
    }

    getPageContextSelection() {
        return this.pageContextSelection ? { ...this.pageContextSelection } : null;
    }

    applyPageContextSelection(selection) {
        if (!this.pageContextActive) return;
        this.pageContextSelection =
            selection && typeof selection === 'object' ? { ...selection } : null;
        this.rememberPageContextSelection(
            this.getPageContextAdapterType(),
            this.pageContextSelection
        );
        this._checkPageContent({ selection: this.pageContextSelection });
        this.invalidatePromptPreview();
    }

    refreshPageContext(selection = null) {
        if (!this.pageContextActive) return;
        if (selection && typeof selection === 'object') {
            this.pageContextSelection = { ...selection };
            this.rememberPageContextSelection(
                this.getPageContextAdapterType(),
                this.pageContextSelection
            );
        }
        this._checkPageContent({
            selection: this.pageContextSelection,
            forceRefresh: true,
        });
        this.invalidatePromptPreview();
    }

    _checkPageContent({ selection = this.pageContextSelection, forceRefresh = false } = {}) {
        this.ui.clearPageContextStatus?.();
        this.ui.updateStatus(t('readingPage'));
        sendToBackground({
            action: 'CHECK_PAGE_CONTEXT',
            selection: selection || null,
            forceRefresh: forceRefresh === true,
        });
    }

    buildPageContextDiagnostics(payload = {}) {
        const metadata =
            payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {};
        const session = this.sessionManager.getCurrentSession();
        return {
            capturedAt: new Date().toISOString(),
            adapter: payload.adapter || 'generic',
            complete: payload.complete === true,
            page: {
                url: this.currentTabUrl || null,
                title: this.currentTabTitle || null,
                tabId: this.currentTabId || null,
            },
            content: {
                characterCount: Number(payload.length) || 0,
                assetCount: Number(payload.assetCount) || 0,
                ...metadata,
            },
            requestContext: {
                provider: this.getSelectedProvider(),
                model: this.getSelectedModel(),
                sessionId: session?.id || null,
                requestId: this.generatingRequestId || null,
                pageContextActive: this.pageContextActive === true,
            },
            sourceSelection: {
                current: payload.selection || metadata.selection || null,
                units: Array.isArray(payload.units) ? payload.units : [],
                snapshotKey: payload.snapshotKey || metadata.snapshotKey || null,
            },
            conversationMemory: {
                ...this.contextSettings,
                provider: this.getSelectedProvider(),
                effective: this.getSelectedProvider() !== 'web',
                status: this.getConversationMemoryStatus(),
            },
            sourceBudget: {
                characterCount: Number(payload.length) || 0,
                warningThreshold: PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS,
                isLong: (Number(payload.length) || 0) > PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS,
            },
        };
    }

    formatDiscourseSelection(
        selection = {},
        metadata = {},
        numberFormat = new Intl.NumberFormat()
    ) {
        const selectedPostCount = Number(metadata.selectedPostCount) || 0;
        const selectedReplyCount = Number(metadata.selectedReplyPostCount) || 0;
        const mode = selection.mode || 'top-liked';
        if (mode === 'top-liked') {
            return t('discourseSelectionTopLiked').replace(
                '{count}',
                numberFormat.format(selectedReplyCount)
            );
        }
        if (mode === 'all') return t('discourseSelectionAll');
        if (mode === 'recent') {
            return t('discourseSelectionRecent').replace(
                '{count}',
                numberFormat.format(selectedPostCount)
            );
        }
        if (mode === 'range') {
            return t('discourseSelectionRange')
                .replace('{start}', selection.start || 1)
                .replace('{end}', selection.end || selection.start || 1);
        }
        if (mode === 'op-only') return t('discourseSelectionOpOnly');
        if (mode === 'liked') return t('discourseSelectionLiked');
        if (mode === 'min-likes') {
            return t('discourseSelectionMinLikes').replace('{count}', selection.minLikes || 1);
        }
        if (mode === 'author') {
            return t('discourseSelectionAuthor').replace('{author}', selection.author || '');
        }
        if (mode === 'keyword') {
            return t('discourseSelectionKeyword').replace('{keyword}', selection.keyword || '');
        }
        if (mode === 'important') {
            return t('discourseSelectionImportant').replace(
                '{count}',
                numberFormat.format(selectedPostCount)
            );
        }
        return t('discourseSelectionManual').replace(
            '{count}',
            numberFormat.format(selectedPostCount)
        );
    }

    toggleLiveArtifacts(forceState = null) {
        const nextState = forceState === null ? !this.liveArtifactsEnabled : forceState === true;
        this.liveArtifactsEnabled = nextState;
        this.ui.chat.toggleLiveArtifacts?.(this.liveArtifactsEnabled);
        this.invalidatePromptPreview();
    }

    getUiLanguage() {
        const lang = document.documentElement.lang || '';
        return lang.toLowerCase().startsWith('en') ? 'en' : 'zh';
    }

    async handleLiveArtifactFollowUp(payload) {
        const prompt = formatLiveArtifactFollowupPrompt(payload, this.getUiLanguage());
        if (!prompt) return false;

        await this.prompt.sendText(prompt);
        return true;
    }

    setBrowserControlActiveState(active) {
        const changed = this.browserControlActive !== (active === true);
        this.browserControlActive = active === true;

        const browserControlButton = document.getElementById('browser-control-btn');
        if (browserControlButton) {
            browserControlButton.classList.toggle('active', this.browserControlActive);
            browserControlButton.setAttribute(
                'aria-pressed',
                this.browserControlActive ? 'true' : 'false'
            );
        }

        this.ui.setBrowserControlVisible(this.browserControlActive);
        if (changed) this.invalidatePromptPreview();
    }

    toggleBrowserControl(forceState = null) {
        if (forceState !== null) {
            if (this.browserControlActive === forceState) return;
            this.setBrowserControlActiveState(forceState);
        } else {
            this.setBrowserControlActiveState(!this.browserControlActive);
        }

        // Signal background to start/stop debugger session immediately
        sendToBackground({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: this.browserControlActive,
            hostIsTab: this.hostIsTab,
        });
    }

    handleTabSwitcher() {
        sendToBackground({ action: 'GET_OPEN_TABS' });
    }

    handleTabSelected(tabId, shouldSwitch = true) {
        this.invalidatePromptPreview();
        sendToBackground({ action: 'SWITCH_TAB', tabId: tabId, switchVisual: shouldSwitch });
    }

    handleNewChat() {
        this.invalidatePromptPreview();
        this.sessionFlow.handleNewChat();
    }

    switchToSession(sessionId) {
        this.invalidatePromptPreview();
        this.sessionFlow.switchToSession(sessionId);
    }

    rerender() {
        const currentId = this.sessionManager.currentSessionId;
        if (currentId) {
            this.switchToSession(currentId);
        }
    }

    normalizeChatRoute(route) {
        const provider = String(route?.provider || '').trim();
        const model = String(route?.model || '').trim();
        return provider && model ? { provider, model } : null;
    }

    chatRoutesEqual(left, right) {
        const a = this.normalizeChatRoute(left);
        const b = this.normalizeChatRoute(right);
        return Boolean(a && b && a.provider === b.provider && a.model === b.model);
    }

    persistResolvedChatRoute(route) {
        const normalized = this.normalizeChatRoute(route);
        if (!normalized) return null;

        const session = this.sessionManager.getCurrentSession();
        if (session) {
            if (!this.chatRoutesEqual(session.route, normalized)) {
                session.route = normalized;
                saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
                    type: 'updateSessionMetadata',
                    sessionId: session.id,
                    fields: ['route'],
                });
            }
        } else {
            this.draftChatRoute = normalized;
        }
        return normalized;
    }

    showModelRouteFallback(requestedRoute, resolvedRoute) {
        const requested = this.normalizeChatRoute(requestedRoute);
        const resolved = this.normalizeChatRoute(resolvedRoute);
        if (!requested || !resolved || this.chatRoutesEqual(requested, resolved)) return;

        const selectedOption = this.ui.modelSelect?.selectedOptions?.[0];
        const modelLabel = selectedOption?.dataset?.modelLabel || resolved.model;
        const providerLabel =
            selectedOption?.dataset?.providerLabel || getProviderLabel(resolved.provider);
        const message = t('modelRouteFallback')
            .replace('{model}', modelLabel)
            .replace('{provider}', providerLabel);
        this.ui.updateStatus?.(message);
        setTimeout(() => {
            if (!this.isGenerating) this.ui.updateStatus?.('');
        }, 5000);
    }

    handleModelOptionsChanged({ meta = {}, requestedRoute = null, selectedRoute = null } = {}) {
        if (!this.sessionManager.getCurrentSession() && meta.providerChanged) {
            const nextDefault = this.getDefaultChatRoute();
            this.draftChatRoute = nextDefault;
            this.syncChatRouteUi(nextDefault, { notifyOnFallback: false });
            this.refreshProviderAwareContextState({ invalidatePreview: true });
            return;
        }

        const requested = this.normalizeChatRoute(requestedRoute) || this.getCurrentChatRoute();
        const selected = this.normalizeChatRoute(selectedRoute);
        if (!selected) {
            this.syncChatRouteUi(requested);
            this.refreshProviderAwareContextState({ invalidatePreview: true });
            return;
        }

        this.persistResolvedChatRoute(selected);
        if (!this.chatRoutesEqual(requested, selected)) {
            this.showModelRouteFallback(requested, selected);
        }
        this.refreshProviderAwareContextState({ invalidatePreview: true });
    }

    getDefaultChatRoute() {
        return (
            getDefaultModelRoute(this.ui.settings?.connectionData || {}) || {
                provider: DEFAULT_PROVIDER,
                model: DEFAULT_STORED_GEMINI_MODEL,
            }
        );
    }

    getCurrentChatRoute() {
        const sessionRoute = this.normalizeChatRoute(
            this.sessionManager.getCurrentSession()?.route
        );
        return (
            sessionRoute ||
            this.normalizeChatRoute(this.draftChatRoute) ||
            this.getDefaultChatRoute()
        );
    }

    getSelectedProvider() {
        return (
            this.ui.getSelectedModelRoute?.()?.provider ||
            this.getCurrentChatRoute()?.provider ||
            DEFAULT_PROVIDER
        );
    }

    getSelectedModel() {
        return (
            this.ui.getSelectedModelRoute?.()?.model ||
            this.getCurrentChatRoute()?.model ||
            DEFAULT_STORED_GEMINI_MODEL
        );
    }

    isSelectedRouteAvailable() {
        return Boolean(this.ui.modelSelect?.selectedOptions?.[0]);
    }

    getConnectionProvider() {
        return this.getSelectedProvider();
    }

    syncChatRouteUi(route = this.getCurrentChatRoute(), { notifyOnFallback = true } = {}) {
        const requested = this.normalizeChatRoute(route) || this.getDefaultChatRoute();
        const selectedRoute = this.ui.updateModelList?.(
            this.ui.settings?.connectionData || {},
            requested
        );
        const resolved =
            this.normalizeChatRoute(selectedRoute) ||
            this.normalizeChatRoute(requested) ||
            this.getDefaultChatRoute();

        if (resolved) {
            this.persistResolvedChatRoute(resolved);
            if (notifyOnFallback && !this.chatRoutesEqual(requested, resolved)) {
                this.showModelRouteFallback(requested, resolved);
            }
        }
        this.refreshPageContextStatus();
        return resolved;
    }

    applyDraftChatRouteToSession(session) {
        if (!session) return;
        session.route = this.normalizeChatRoute(this.draftChatRoute) || this.getDefaultChatRoute();
    }

    setHostContext(context = {}) {
        this.hostIsTab = context.isTab === true;
    }

    handleModelChange(provider, model) {
        const route = this.normalizeChatRoute({ provider, model });
        if (!route) return false;

        const session = this.sessionManager.getCurrentSession();
        if (session) {
            session.route = route;
            saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
                type: 'updateSessionMetadata',
                sessionId: session.id,
                fields: ['route'],
            });
        } else {
            this.draftChatRoute = route;
        }

        const connectionData = this.ui.settings?.connectionData;
        if (route.provider === 'openai' && connectionData) {
            connectionData.openaiSelectedModel = route.model;
        }
        if (isDedicatedApiProvider(route.provider) && connectionData) {
            const providers = connectionData.dedicatedApiProviders || {};
            const current = providers[route.provider] || { provider: route.provider };
            connectionData.dedicatedApiProviders = {
                ...providers,
                [route.provider]: {
                    ...current,
                    selectedModel: route.model,
                },
            };
        }

        if (route.provider === 'web') {
            this.syncWebThinkingForModel(route.model, {
                provider: route.provider,
                saveIfChanged: true,
            });
        } else {
            this.ui.updateWebThinkingToggle?.(connectionData, route);
        }

        window.parent.postMessage(
            {
                action: 'SAVE_MODEL',
                payload: route,
            },
            '*'
        );
        this.refreshProviderAwareContextState({ invalidatePreview: true });
        return true;
    }

    syncWebThinkingForModel(
        model = this.getSelectedModel(),
        { provider = this.getSelectedProvider(), saveIfChanged = false } = {}
    ) {
        const connectionData = this.ui.settings?.connectionData;
        if (!connectionData) return null;

        if (provider !== 'web') {
            this.ui.updateWebThinkingToggle?.(connectionData, { provider, model });
            return null;
        }

        const previousLevel = connectionData.webThinkingLevel;
        const nextLevel = normalizeWebThinkingLevelForModel(model, previousLevel);
        connectionData.webThinkingLevel = nextLevel;
        this.ui.updateWebThinkingToggle?.(connectionData, { provider, model });

        if (saveIfChanged && previousLevel && previousLevel !== nextLevel) {
            window.parent.postMessage(
                {
                    action: 'SAVE_WEB_THINKING_LEVEL',
                    payload: nextLevel,
                },
                '*'
            );
        }

        return nextLevel;
    }

    handleWebThinkingToggle() {
        const connectionData = this.ui.settings?.connectionData;
        if (!connectionData) return;

        const provider = this.getSelectedProvider();
        const model = this.getSelectedModel();
        if (provider !== 'web') {
            this.ui.updateWebThinkingToggle?.(connectionData, { provider, model });
            return;
        }

        const nextLevel = getNextWebThinkingLevel(model, connectionData.webThinkingLevel);
        connectionData.webThinkingLevel = nextLevel;
        this.ui.updateWebThinkingToggle?.(connectionData, { provider, model });
        window.parent.postMessage(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: nextLevel,
            },
            '*'
        );
        this.invalidatePromptPreview();
    }

    handleDeleteSession(sessionId) {
        this.sessionFlow.handleDeleteSession(sessionId);
    }

    handleCancel() {
        this.prompt.cancel();
    }

    handleSendMessage() {
        this.prompt.send();
    }

    saveCurrentTabSessionBinding(sessionId) {
        if (!Number.isInteger(this.currentTabId) || this.currentTabId <= 0) return;
        window.parent.postMessage(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: this.currentTabId,
                    sessionId,
                },
            },
            '*'
        );
    }

    getBoundSession() {
        return this.boundSessionId ? this.sessionManager.getSessionById(this.boundSessionId) : null;
    }

    restoreRememberedTabSession() {
        const boundSession = this.getBoundSession();
        if (boundSession) {
            if (this.sessionManager.currentSessionId !== boundSession.id) {
                this.switchToSession(boundSession.id);
            }
            return;
        }

        this.sessionFlow.enterDraft();
    }

    getMessageCount(session) {
        return Array.isArray(session?.messages) ? session.messages.length : 0;
    }

    hasNewAiMessage(session, previousMessageCount) {
        const messages = Array.isArray(session?.messages) ? session.messages : [];
        if (messages.length <= previousMessageCount) return false;
        return messages.slice(previousMessageCount).some((message) => message?.role === 'ai');
    }

    syncCurrentSessionFromStorage(sessionId, previousMessageCount) {
        const session = this.sessionManager.getSessionById(sessionId);
        if (!this.hasNewAiMessage(session, previousMessageCount)) return false;

        const scrollState = this.ui.getChatScrollState ? this.ui.getChatScrollState() : null;
        this.sessionFlow.switchToSession(sessionId, {
            restoreScrollState: scrollState,
            preserveInputDraft: true,
        });
        this.messageHandler.markSessionRenderedFromStorage(
            sessionId,
            this.getMessageCount(session)
        );
        return true;
    }

    async handleIncomingMessage(event) {
        const { action, payload } = event.data || {};
        if (!action) return;

        if (action === 'RESTORE_SIDEBAR_BEHAVIOR') {
            this.sidebarRestoreBehavior = payload;
            this.ui.settings.updateSidebarBehavior(payload);
            return;
        }
        if (action === 'RESTORE_SIDE_PANEL_SCOPE') {
            this.sidePanelScope = payload || DEFAULT_SIDE_PANEL_SCOPE;
            this.ui.settings.updateSidePanelScope(payload);
            return;
        }
        if (action === 'RESTORE_CONTEXT_SETTINGS') {
            this.contextSettings = this.normalizeConversationMemorySettings(payload);
            this.ui.settings.updateContextSettings(this.contextSettings);
            this.refreshProviderAwareContextState();
            return;
        }
        if (action === 'RESTORE_PAGE_CONTEXT_SELECTION_PREFERENCES') {
            this.pageContextSelectionPreferences =
                normalizePageContextSelectionPreferences(payload);
            if (this.pageContextActive && !this.pageContextSelection) {
                this.pageContextSelection = this.getRememberedPageContextSelectionForCurrentPage();
            }
            return;
        }
        if (action === 'RESTORE_CODE_BLOCK_PREFERENCES') {
            this.ui.chat?.setCodeBlockPreferences?.(payload);
            return;
        }
        if (action === 'RESTORE_COMPOSER_TOOL_LAYOUT') {
            this.composerToolLayout = normalizeComposerToolLayout(payload);
            this.ui.composerTools?.setLayout?.(this.composerToolLayout);
            return;
        }
        if (action === 'RESTORE_SYSTEM_PROMPT_PRESETS') {
            this.systemPromptPresets = normalizeSystemPromptPresets(payload);
            this.ui.composerTools?.setPresets?.(this.systemPromptPresets);
            this.syncSystemPromptPresetUi();
            return;
        }
        if (action === 'RESTORE_SIDE_PANEL_TAB_CONTEXT') {
            const previousTabUrl = this.currentTabUrl;
            const previousTabId = this.currentTabId;
            this.currentTabId = payload?.tabId || null;
            this.currentTabUrl = payload?.url || '';
            this.currentTabTitle = payload?.title || '';
            this.boundSessionId = payload?.sessionId || null;
            if (previousTabId !== this.currentTabId || previousTabUrl !== this.currentTabUrl) {
                this.invalidatePromptPreview();
            }
            const pageContextAvailable =
                Number.isInteger(this.currentTabId) && this.currentTabId > 0;
            this.ui.setPageContextAvailable?.(pageContextAvailable);
            // When no webpage is bound the toggle is disabled — clear sticky "on"
            // so UI and SEND_PROMPT includePageContext stay consistent.
            if (!pageContextAvailable && this.pageContextActive) {
                this.pageContextActive = false;
                this.ui.chat?.togglePageContext?.(false);
                this.ui.chat?.syncSendEnabled?.();
                this.ui.clearPageContextStatus?.();
            }
            if (
                this.pageContextActive &&
                previousTabUrl &&
                this.currentTabUrl &&
                previousTabUrl !== this.currentTabUrl
            ) {
                this.pageContextSelection = this.getRememberedPageContextSelectionForCurrentPage();
                this.pageContextUnits = [];
                this.pageContextSnapshotKey = null;
                this.pageContextSourceStatusText = '';
                this.pageContextCharacterCount = 0;
                this.lastPageContextDiagnostics = null;
                this._checkPageContent({ forceRefresh: true });
            }
            if (this.sessionsRestored && this.sidePanelScope === DEFAULT_SIDE_PANEL_SCOPE) {
                this.restoreRememberedTabSession();
            }
            return;
        }
        if (action === 'RESTORE_GROUPS') {
            this.sessionManager.setGroups(payload);
            if (this.sessionsRestored) {
                this.sessionFlow.refreshHistoryUI();
            }
            return;
        }

        if (action === 'RESTORE_SESSIONS') {
            const restoredSessions = Array.isArray(payload) ? payload : [];
            const previousCurrentId = this.sessionManager.currentSessionId;
            const previousCurrentSession = this.sessionManager.getCurrentSession();
            const previousMessageCount = this.getMessageCount(previousCurrentSession);

            this.sessionManager.setSessions(restoredSessions);
            this.sessionsRestored = true;
            this.sessionFlow.refreshHistoryUI();
            this.syncSystemPromptPresetUi();
            if (this.sessionManager.sessions.length !== restoredSessions.length) {
                saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
                    type: 'pruneSessions',
                });
            }

            if (previousCurrentId && previousCurrentSession) {
                this.syncCurrentSessionFromStorage(previousCurrentId, previousMessageCount);
            }

            const currentId = this.sessionManager.currentSessionId;
            const currentSessionExists = this.sessionManager.getCurrentSession();

            // If we are initializing (no current session yet), apply the behavior logic
            if (!currentId || !currentSessionExists) {
                const sorted = this.sessionManager.getSortedSessions();

                let shouldRestore = false;

                if (this.sidebarRestoreBehavior === 'new') {
                    shouldRestore = false;
                } else if (this.sidebarRestoreBehavior === 'restore') {
                    shouldRestore = true;
                } else {
                    // 'auto' mode: Restore if last active within 10 minutes
                    if (sorted.length > 0) {
                        const lastActive = sorted[0].timestamp;
                        const now = Date.now();
                        const tenMinutes = 10 * 60 * 1000;
                        if (now - lastActive < tenMinutes) {
                            shouldRestore = true;
                        }
                    }
                }

                if (this.sidePanelScope === DEFAULT_SIDE_PANEL_SCOPE) {
                    this.restoreRememberedTabSession();
                } else if (shouldRestore && sorted.length > 0) {
                    this.switchToSession(sorted[0].id);
                } else {
                    this.handleNewChat();
                }
            }
            return;
        }

        if (action === 'RESTORE_CONNECTION_SETTINGS') {
            this.ui.settings.updateConnectionSettings(payload);
            // The model list depends on the full connection settings payload.
            if (!this.sessionManager.getCurrentSession() && !this.draftChatRoute) {
                this.draftChatRoute = this.getDefaultChatRoute();
            }
            this.syncChatRouteUi();
            this.invalidatePromptPreview();
            return;
        }

        if (action === 'BACKGROUND_MESSAGE' && payload && typeof payload === 'object') {
            if (payload.action === 'PROMPT_PREVIEW_RESULT') {
                this.ui.handleRequestPreviewResult?.(payload);
                return;
            }
            if (payload.action === 'SWITCH_SESSION') {
                this.switchToSession(payload.sessionId);
                return;
            }
            if (payload.action === 'ACTIVATE_BROWSER_CONTROL') {
                this.toggleBrowserControl(true);
                if (this.ui.inputFn) this.ui.inputFn.focus();
                return;
            }
            if (payload.action === 'BROWSER_CONTROL_TOGGLE_RESULT') {
                if (payload.status === 'error' && this.browserControlActive === payload.enabled) {
                    this.setBrowserControlActiveState(!payload.enabled);
                    this.ui.updateStatus(payload.error || 'Browser control could not be updated.');
                    setTimeout(() => {
                        if (!this.isGenerating) this.ui.updateStatus('');
                    }, 3000);
                }
                return;
            }
            if (payload.action === 'BACKGROUND_REQUEST_ERROR') {
                if (payload.requestAction === 'PREVIEW_PROMPT') {
                    this.ui.handleRequestPreviewResult?.({
                        action: 'PROMPT_PREVIEW_RESULT',
                        status: 'error',
                        error: payload.error || t('requestPreviewFailed'),
                    });
                    return;
                }
                if (payload.requestAction === 'CHECK_PAGE_CONTEXT') {
                    this.pageContextSourceStatusText = '';
                    this.pageContextCharacterCount = 0;
                    this.lastPageContextDiagnostics = null;
                    this.ui.clearPageContextStatus?.();
                    this.ui.updateStatus(payload.error || t('pageContextReadFailed'));
                    setTimeout(() => {
                        if (!this.isGenerating) this.ui.updateStatus('');
                    }, 5000);
                    return;
                }
                // SEND_PROMPT sets isGenerating before the parent forwards the
                // message. Clear loading if sendMessage failed mid-flight.
                this.prompt.forceClearGenerating({
                    status: payload.error || 'Background request failed.',
                    keepStatusMs: 3000,
                });
                return;
            }
            if (payload.action === 'SERVICE_WORKER_STARTED') {
                // Side panel can outlive a SW restart with a zombie generating flag.
                if (this.isGenerating) {
                    const workerStartedAt = Number(payload.ts) || 0;
                    const generationStartedAt = this.prompt?.generationStartedAt || 0;
                    const lastActivityAt = this.prompt?.lastGenerationActivityAt || 0;
                    const workerWasWokenByCurrentSend =
                        workerStartedAt > 0 &&
                        generationStartedAt > 0 &&
                        lastActivityAt === generationStartedAt &&
                        Math.abs(workerStartedAt - generationStartedAt) <= 3000;

                    if (!workerWasWokenByCurrentSend) {
                        console.warn(
                            '[Gemini Nexus] Clearing stuck generating state after service worker start'
                        );
                        this.prompt.forceClearGenerating();
                    }
                }
                return;
            }
            if (payload.action === 'OPEN_TABS_RESULT') {
                if (payload.error) {
                    this.ui.updateStatus(payload.error);
                    setTimeout(() => {
                        if (!this.isGenerating) this.ui.updateStatus('');
                    }, 3000);
                    return;
                }
                this.ui.openTabSelector(
                    payload.tabs,
                    (tabId, shouldSwitch) => this.handleTabSelected(tabId, shouldSwitch),
                    payload.lockedTabId
                );
                return;
            }
            if (payload.action === 'TAB_LOCKED') {
                if (this.ui && this.ui.updateBrowserControlState) {
                    this.ui.updateBrowserControlState({
                        tab: payload.tab || null,
                        attached: payload.attached === true,
                    });
                } else if (this.ui && this.ui.tabSelector) {
                    this.ui.tabSelector.updateTrigger(payload.tab);
                }
                this.invalidatePromptPreview();
                return;
            }
            if (payload.action === 'PAGE_CONTEXT_INVALIDATED') {
                if (!this.pageContextActive) return;
                if (
                    Number.isInteger(payload.tabId) &&
                    Number.isInteger(this.currentTabId) &&
                    payload.tabId !== this.currentTabId
                ) {
                    return;
                }
                const activeAdapter = this.getPageContextAdapterType();
                if (payload.adapter && activeAdapter && payload.adapter !== activeAdapter) {
                    return;
                }
                this.pageContextSnapshotKey = null;
                if (this.lastPageContextDiagnostics?.sourceSelection) {
                    this.lastPageContextDiagnostics = {
                        ...this.lastPageContextDiagnostics,
                        sourceSelection: {
                            ...this.lastPageContextDiagnostics.sourceSelection,
                            stale: true,
                        },
                    };
                }
                this.refreshProviderAwareContextState({ invalidatePreview: true });
                return;
            }
            if (payload.action === 'PAGE_CONTEXT_RESULT') {
                if (!this.pageContextActive) return;

                const pageContentLength = Number(payload.length) || 0;
                const numberFormat = new Intl.NumberFormat();
                const formattedLength = numberFormat.format(pageContentLength);
                const messageCount = Number(payload.metadata?.messageCount) || 0;
                const totalMessageCount =
                    Number(payload.metadata?.totalMessageCount) || messageCount;
                const roundCount = Number(payload.metadata?.questionAnswerRoundCount) || 0;
                const totalRoundCount =
                    Number(payload.metadata?.totalQuestionAnswerRoundCount) || roundCount;
                this.pageContextSelection =
                    payload.selection || payload.metadata?.selection || null;
                this.pageContextUnits = Array.isArray(payload.units) ? payload.units : [];
                this.pageContextSnapshotKey =
                    payload.snapshotKey || payload.metadata?.snapshotKey || null;
                const selectionMode = this.pageContextSelection?.mode || 'all';
                const selectionText =
                    selectionMode === 'recent'
                        ? t('pageContextSelectionRecent').replace(
                              '{count}',
                              numberFormat.format(roundCount)
                          )
                        : selectionMode === 'range'
                          ? t('pageContextSelectionRange')
                                .replace('{start}', this.pageContextSelection?.start || 1)
                                .replace('{end}', this.pageContextSelection?.end || roundCount)
                          : selectionMode === 'manual'
                            ? t('pageContextSelectionManual').replace(
                                  '{count}',
                                  numberFormat.format(roundCount)
                              )
                            : t('pageContextSelectionAll');
                const selectionDisplay =
                    this.pageContextSelection?.roleMode === 'user-only'
                        ? `${selectionText}${t('pageContextSelectionUserOnlySuffix')}`
                        : selectionText;
                let statusMessage;
                if (payload.adapter === 'chatgpt' && messageCount > 0) {
                    statusMessage = t('chatGptConversationSelectionPersistent')
                        .replace('{selection}', selectionDisplay)
                        .replace('{selectedRounds}', numberFormat.format(roundCount))
                        .replace('{totalRounds}', numberFormat.format(totalRoundCount))
                        .replace('{selectedMessages}', numberFormat.format(messageCount))
                        .replace('{totalMessages}', numberFormat.format(totalMessageCount))
                        .replace('{count}', formattedLength);
                } else if (payload.adapter === 'discourse') {
                    const selectedPostCount = Number(payload.metadata?.selectedPostCount) || 0;
                    const totalPostCount =
                        Number(payload.metadata?.totalPostCount) || selectedPostCount;
                    const siteName = String(payload.metadata?.siteName || 'Discourse');
                    const discourseSelection = this.formatDiscourseSelection(
                        this.pageContextSelection || {},
                        payload.metadata || {},
                        numberFormat
                    );
                    statusMessage = t('discourseTopicSelectionPersistent')
                        .replace('{site}', siteName)
                        .replace('{selection}', discourseSelection)
                        .replace('{selected}', numberFormat.format(selectedPostCount))
                        .replace('{total}', numberFormat.format(totalPostCount))
                        .replace('{count}', formattedLength);
                } else {
                    statusMessage = t('pageReadSuccess').replace('{count}', formattedLength);
                }
                this.pageContextCharacterCount = pageContentLength;
                this.pageContextSourceStatusText = statusMessage;
                // Adapter results describe what was available on this page.
                // Only explicit Apply/Refresh actions are allowed to update the
                // portable preference used by other conversations/topics.
                this.lastPageContextDiagnostics = this.buildPageContextDiagnostics(payload);
                this.refreshProviderAwareContextState({ invalidatePreview: true });
                return;
            }

            await this.messageHandler.handle(payload);
        }
    }
}
