import {
    DEFAULT_MCP_HTTP_URL,
    DEFAULT_MCP_SSE_URL,
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_MCP_WS_URL,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_OPENAI_MODEL,
    DEFAULT_PROVIDER,
    DEFAULT_STORED_GEMINI_MODEL,
    DEFAULT_THINKING_LEVEL,
} from '../config/constants.js';
import { createPrefixedId } from '../utils/index.js';
import { normalizeWebThinkingLevel } from '../models/web_thinking.js';
import { normalizeOpenAIWebSearchSettings } from './openai.js';
import {
    DEDICATED_API_STORAGE_KEYS,
    createDedicatedApiSettingsPayload,
    createDedicatedApiStorageUpdate,
    getDedicatedApiSelectedModel,
    isDedicatedApiProvider,
} from './dedicated_providers.js';

export const CONNECTION_STORAGE_KEYS = [
    'geminiProvider',
    'geminiUseOfficialApi',
    'geminiModel',
    'geminiWebThinkingLevel',
    'geminiWebTemporaryChat',
    'geminiAccountIndices',
    'geminiWebAccountIndex',
    'geminiWebModelCatalogByAccount',
    'geminiWebSkillsByAccount',
    'geminiWebCapabilitiesUpdatedAtByAccount',
    'geminiWebModelsUpdatedAtByAccount',
    'geminiWebSkillsUpdatedAtByAccount',
    'geminiOfficialBaseUrl',
    'geminiApiKey',
    'geminiOfficialModel',
    'geminiThinkingLevel',
    'geminiOfficialWebSearch',
    'geminiOpenaiBaseUrl',
    'geminiOpenaiApiKey',
    'geminiOpenaiModel',
    'geminiOpenaiSelectedModel',
    'geminiOpenaiThinkingLevel',
    'geminiOpenaiUseResponsesApi',
    'geminiOpenaiWebSearchMode',
    'geminiOpenaiWebSearch',
    'geminiMcpEnabled',
    'geminiMcpTransport',
    'geminiMcpServerUrl',
    'geminiMcpServers',
    'geminiMcpActiveServerId',
    ...DEDICATED_API_STORAGE_KEYS,
];

const GEMINI_OPENAI_WEB_SEARCH_KEYS = {
    useResponsesApiKey: 'geminiOpenaiUseResponsesApi',
    webSearchKey: 'geminiOpenaiWebSearch',
    webSearchModeKey: 'geminiOpenaiWebSearchMode',
};

export const WEB_CAPABILITY_CACHE_TTL_MS = 10 * 60 * 1000;

function getWebCacheState(entries, updatedAt, now) {
    if (!Array.isArray(entries) || !Number.isFinite(updatedAt) || updatedAt <= 0) {
        return 'unavailable';
    }
    return now - updatedAt <= WEB_CAPABILITY_CACHE_TTL_MS ? 'ready' : 'stale';
}

export function getWebCapabilityCache(
    storageData = {},
    accountIndex = getWebAccountIndex(storageData),
    now = Date.now()
) {
    const models = storageData.geminiWebModelCatalogByAccount?.[accountIndex];
    const skills = storageData.geminiWebSkillsByAccount?.[accountIndex];
    const legacyUpdatedAt =
        Number(storageData.geminiWebCapabilitiesUpdatedAtByAccount?.[accountIndex]) || null;
    const modelsUpdatedAt =
        Number(storageData.geminiWebModelsUpdatedAtByAccount?.[accountIndex]) || legacyUpdatedAt;
    const skillsUpdatedAt =
        Number(storageData.geminiWebSkillsUpdatedAtByAccount?.[accountIndex]) || legacyUpdatedAt;

    return {
        webModels: Array.isArray(models) ? models : [],
        webSkills: Array.isArray(skills) ? skills : [],
        webModelsUpdatedAt: modelsUpdatedAt,
        webSkillsUpdatedAt: skillsUpdatedAt,
        webModelsState: getWebCacheState(models, modelsUpdatedAt, now),
        webSkillsState: getWebCacheState(skills, skillsUpdatedAt, now),
        webCapabilitiesUpdatedAt: legacyUpdatedAt || modelsUpdatedAt || skillsUpdatedAt || null,
    };
}

const LEGACY_OPENAI_WEB_SEARCH_KEYS = {
    fallbackUseResponsesApiKey: 'openaiUseResponsesApi',
    fallbackWebSearchKey: 'openaiWebSearch',
    fallbackWebSearchModeKey: 'openaiWebSearchMode',
};

export function getOpenAIWebSearchStorageKeys({ includeLegacyFallbacks = false } = {}) {
    return includeLegacyFallbacks
        ? { ...GEMINI_OPENAI_WEB_SEARCH_KEYS, ...LEGACY_OPENAI_WEB_SEARCH_KEYS }
        : GEMINI_OPENAI_WEB_SEARCH_KEYS;
}

export function getWebAccountIndices(storageData = {}) {
    const parsed = String(storageData.geminiAccountIndices || '0')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0 && [...value].every((character) => character >= '0' && character <= '9'));
    const unique = [...new Set(parsed)];
    return unique.length > 0 ? unique : ['0'];
}

export function getWebAccountIndex(storageData = {}) {
    const indices = getWebAccountIndices(storageData);
    const selected = String(storageData.geminiWebAccountIndex ?? '').trim();
    return indices.includes(selected) ? selected : indices[0];
}
export function getConnectionProvider(storageData = {}) {
    return (
        storageData.geminiProvider ||
        (storageData.geminiUseOfficialApi === true ? 'official' : DEFAULT_PROVIDER)
    );
}

export function getSelectedModelForProvider(
    storageData = {},
    provider = getConnectionProvider(storageData)
) {
    if (provider === 'openai') {
        return (
            storageData.geminiOpenaiSelectedModel || storageData.geminiModel || DEFAULT_OPENAI_MODEL
        );
    }

    if (isDedicatedApiProvider(provider)) {
        return getDedicatedApiSelectedModel(storageData, provider);
    }

    return storageData.geminiModel || DEFAULT_STORED_GEMINI_MODEL;
}

export function createConnectionSettingsPayload(storageData = {}, options = {}) {
    const provider = getConnectionProvider(storageData);
    const selectedModel = getSelectedModelForProvider(storageData, provider);
    const openaiSettings = normalizeOpenAIWebSearchSettings(
        storageData,
        getOpenAIWebSearchStorageKeys(options)
    );
    const webAccountIndices = getWebAccountIndices(storageData);
    const webAccountIndex = getWebAccountIndex(storageData);
    const webCapabilityCache = getWebCapabilityCache(storageData, webAccountIndex);

    return {
        provider,
        useOfficialApi: storageData.geminiUseOfficialApi === true,
        selectedModel,
        webThinkingLevel: normalizeWebThinkingLevel(storageData.geminiWebThinkingLevel),
        webTemporaryChat: storageData.geminiWebTemporaryChat === true,
        webAccountIndex,
        webAccountIndices,
        ...webCapabilityCache,
        openaiSelectedModel: storageData.geminiOpenaiSelectedModel || '',
        officialBaseUrl: storageData.geminiOfficialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        apiKey: storageData.geminiApiKey || '',
        officialModel: storageData.geminiOfficialModel || DEFAULT_OFFICIAL_MODELS,
        thinkingLevel: storageData.geminiThinkingLevel || DEFAULT_THINKING_LEVEL,
        officialWebSearch: storageData.geminiOfficialWebSearch === true,
        openaiBaseUrl: storageData.geminiOpenaiBaseUrl || '',
        openaiApiKey: storageData.geminiOpenaiApiKey || '',
        openaiModel: storageData.geminiOpenaiModel || '',
        openaiThinkingLevel: storageData.geminiOpenaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        openaiUseResponsesApi: openaiSettings.useResponsesApi,
        openaiWebSearch: openaiSettings.webSearch,
        dedicatedApiProviders: createDedicatedApiSettingsPayload(storageData),
        mcpEnabled: storageData.geminiMcpEnabled === true,
        mcpTransport: storageData.geminiMcpTransport || DEFAULT_MCP_TRANSPORT,
        mcpServerUrl: storageData.geminiMcpServerUrl || DEFAULT_MCP_HTTP_URL,
        mcpServers: Array.isArray(storageData.geminiMcpServers)
            ? storageData.geminiMcpServers
            : null,
        mcpActiveServerId: storageData.geminiMcpActiveServerId || null,
    };
}

export function createConnectionStorageUpdate(payload = {}) {
    return {
        geminiProvider: payload.provider,
        geminiUseOfficialApi: payload.provider === 'official',
        geminiWebThinkingLevel: normalizeWebThinkingLevel(payload.webThinkingLevel),
        geminiWebTemporaryChat: payload.webTemporaryChat === true,
        geminiWebAccountIndex: String(payload.webAccountIndex || '0'),
        geminiOfficialBaseUrl: payload.officialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        geminiApiKey: payload.apiKey || '',
        geminiOfficialModel: payload.officialModel || DEFAULT_OFFICIAL_MODELS,
        geminiThinkingLevel: payload.thinkingLevel || DEFAULT_THINKING_LEVEL,
        geminiOfficialWebSearch: payload.officialWebSearch === true,
        geminiOpenaiBaseUrl: payload.openaiBaseUrl || '',
        geminiOpenaiApiKey: payload.openaiApiKey || '',
        geminiOpenaiModel: payload.openaiModel || '',
        geminiOpenaiThinkingLevel: payload.openaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        geminiOpenaiUseResponsesApi: payload.openaiUseResponsesApi === true,
        geminiOpenaiWebSearch: payload.openaiWebSearch === true,
        ...createDedicatedApiStorageUpdate(payload.dedicatedApiProviders),
        geminiMcpEnabled: payload.mcpEnabled === true,
        geminiMcpTransport: payload.mcpTransport || DEFAULT_MCP_TRANSPORT,
        geminiMcpServerUrl: payload.mcpServerUrl || '',
        geminiMcpServers: Array.isArray(payload.mcpServers) ? payload.mcpServers : [],
        geminiMcpActiveServerId: payload.mcpActiveServerId || null,
    };
}

export function getDefaultMcpUrlForTransport(transport) {
    const normalized = String(transport || DEFAULT_MCP_TRANSPORT).toLowerCase();
    if (normalized === 'ws' || normalized === 'websocket') return DEFAULT_MCP_WS_URL;
    if (normalized === 'streamable-http' || normalized === 'streamablehttp') {
        return DEFAULT_MCP_HTTP_URL;
    }
    return DEFAULT_MCP_SSE_URL;
}

export function createDefaultMcpServer(id = createPrefixedId('srv')) {
    return {
        id,
        name: 'Local Proxy',
        transport: DEFAULT_MCP_TRANSPORT,
        url: DEFAULT_MCP_HTTP_URL,
        headers: {},
        enabled: true,
        toolMode: 'all',
        enabledTools: [],
    };
}
