import { DEFAULT_PROVIDER } from '../../shared/config/constants.js';
import {
    getDedicatedApiRuntimeSettings,
    isDedicatedApiProvider,
} from '../../shared/settings/dedicated_providers.js';
import { createWebModelOptions } from '../../shared/models/web_models.js';
import { t } from '../core/i18n.js';

const PROVIDER_ORDER = Object.freeze([
    'web',
    'official',
    'openai',
    'openai_official',
    'deepseek',
    'openrouter',
    'dashscope',
    'anthropic',
    'zhipu',
]);

const PROVIDER_LABEL_KEYS = Object.freeze({
    web: 'providerWeb',
    official: 'providerOfficial',
    openai: 'providerOpenAI',
    openai_official: 'providerOpenAIOfficial',
    deepseek: 'providerDeepSeek',
    openrouter: 'providerOpenRouter',
    dashscope: 'providerDashScope',
    anthropic: 'providerAnthropic',
    zhipu: 'providerZhipu',
});

export function getModelProvider(settings) {
    return settings.provider || (settings.useOfficialApi === true ? 'official' : DEFAULT_PROVIDER);
}

function parseConfiguredModels(rawModels) {
    return String(rawModels || '')
        .split(',')
        .map((model) => model.trim())
        .filter(Boolean);
}

export function getProviderLabel(provider) {
    const key = PROVIDER_LABEL_KEYS[provider];
    return key ? t(key) : provider;
}

function normalizeRoute(route) {
    const provider = String(route?.provider || '').trim();
    const model = String(route?.model || '').trim();
    return provider && model ? { provider, model } : null;
}

function createProviderOptions(provider, models, labels = null) {
    const providerLabel = getProviderLabel(provider);
    return models.map((model, index) => ({
        provider,
        model,
        value: model,
        label: labels?.[index] || model,
        providerLabel,
    }));
}

function getProviderModels(settings, provider) {
    if (provider === 'web') {
        const webOptions = createWebModelOptions();
        return {
            configured: true,
            models: webOptions.map((option) => option.value),
            labels: webOptions.map((option) => option.label),
        };
    }

    if (provider === 'official') {
        const models = parseConfiguredModels(settings.officialModel);
        return {
            configured: Boolean(String(settings.apiKey || '').trim()),
            models,
        };
    }

    if (provider === 'openai') {
        const models = parseConfiguredModels(settings.openaiModel);
        return {
            configured: Boolean(String(settings.openaiBaseUrl || '').trim()),
            models,
        };
    }

    if (isDedicatedApiProvider(provider)) {
        const providerSettings = getDedicatedApiRuntimeSettings(settings, provider);
        const models = parseConfiguredModels(providerSettings?.model);
        return {
            configured: Boolean(String(providerSettings?.apiKey || '').trim()),
            models,
        };
    }

    return { configured: false, models: [] };
}

/**
 * Build the flat native-select data set. The visual picker groups these rows
 * by provider, while the hidden select keeps provider and model in separate
 * data attributes so model IDs never need delimiter parsing.
 */
export function createModelOptions(settings = {}) {
    const options = [];

    PROVIDER_ORDER.forEach((provider) => {
        const { configured, models, labels } = getProviderModels(settings, provider);
        if (!configured || models.length === 0) return;
        options.push(...createProviderOptions(provider, models, labels));
    });

    return options;
}

export function getPreferredModel(settings, currentValue, providerOverride = null) {
    const provider = providerOverride || getModelProvider(settings);
    if (provider === 'openai') {
        return settings.openaiSelectedModel || settings.selectedModel || currentValue;
    }
    if (isDedicatedApiProvider(provider)) {
        const providerSettings = getDedicatedApiRuntimeSettings(settings, provider);
        return providerSettings?.selectedModel || settings.selectedModel || currentValue;
    }
    return settings.selectedModel || currentValue;
}

export function resolveAvailableChatRoute(settings = {}, requestedRoute = null) {
    const options = createModelOptions(settings);
    if (options.length === 0) return null;

    const requested = normalizeRoute(requestedRoute);
    if (requested) {
        const exact = options.find(
            (option) => option.provider === requested.provider && option.model === requested.model
        );
        if (exact) return { provider: exact.provider, model: exact.model };

        const sameProviderOptions = options.filter(
            (option) => option.provider === requested.provider
        );
        if (sameProviderOptions.length > 0) {
            const preferred = getPreferredModel(
                settings,
                sameProviderOptions[0].model,
                requested.provider
            );
            const preferredOption = sameProviderOptions.find(
                (option) => option.model === preferred
            );
            const fallback = preferredOption || sameProviderOptions[0];
            return { provider: fallback.provider, model: fallback.model };
        }
    }

    const globalProvider = getModelProvider(settings);
    const globalOptions = options.filter((option) => option.provider === globalProvider);
    if (globalOptions.length > 0) {
        const preferred = getPreferredModel(settings, globalOptions[0].model, globalProvider);
        const preferredOption = globalOptions.find((option) => option.model === preferred);
        const fallback = preferredOption || globalOptions[0];
        return { provider: fallback.provider, model: fallback.model };
    }

    return { provider: options[0].provider, model: options[0].model };
}

export function getDefaultChatRoute(settings = {}) {
    return resolveAvailableChatRoute(settings, null);
}
