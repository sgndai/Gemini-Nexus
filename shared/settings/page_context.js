export const PAGE_CONTEXT_SELECTION_PREFERENCES_STORAGE_KEY =
    'geminiPageContextSelectionPreferences';
export const PAGE_CONTEXT_LONG_SOURCE_WARNING_CHARS = 60000;

export const DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES = Object.freeze({
    chatgpt: Object.freeze({
        mode: 'recent',
        count: 10,
        roleMode: 'all',
        start: 1,
        end: 1,
        unitIds: [],
    }),
    discourse: Object.freeze({
        mode: 'top-liked',
        count: 30,
        minLikes: 1,
        author: '',
        keyword: '',
        unitIds: [],
        manualSort: 'floor',
        includeReplyAncestors: false,
    }),
});

const CHATGPT_MODES = new Set(['all', 'recent', 'range', 'manual']);
const DISCOURSE_MODES = new Set([
    'top-liked',
    'all',
    'recent',
    'range',
    'op-only',
    'liked',
    'min-likes',
    'author',
    'keyword',
    'manual',
    'important',
]);

function normalizePositiveInteger(value, fallback, maximum = 9999) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(maximum, Math.max(1, parsed));
}

function normalizeUnitIds(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(String).filter(Boolean))].slice(0, 10000);
}

export function normalizeChatGptPageContextSelection(value = {}) {
    const defaults = DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES.chatgpt;
    const mode = CHATGPT_MODES.has(value?.mode) ? value.mode : defaults.mode;
    const start = normalizePositiveInteger(value?.start, defaults.start);
    const end = Math.max(start, normalizePositiveInteger(value?.end, defaults.end));
    return {
        mode,
        count: normalizePositiveInteger(value?.count, defaults.count, 500),
        roleMode: value?.roleMode === 'user-only' ? 'user-only' : defaults.roleMode,
        start,
        end,
        unitIds: normalizeUnitIds(value?.unitIds),
    };
}

export function normalizeDiscoursePageContextSelection(value = {}) {
    const defaults = DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES.discourse;
    const mode = DISCOURSE_MODES.has(value?.mode) ? value.mode : defaults.mode;
    const start = normalizePositiveInteger(value?.start, 1);
    const end = Math.max(start, normalizePositiveInteger(value?.end, start));
    return {
        mode,
        count: normalizePositiveInteger(value?.count, defaults.count),
        start,
        end,
        minLikes: normalizePositiveInteger(value?.minLikes, defaults.minLikes),
        author: String(value?.author || '')
            .trim()
            .slice(0, 200),
        keyword: String(value?.keyword || '')
            .trim()
            .slice(0, 500),
        unitIds: normalizeUnitIds(value?.unitIds),
        manualSort: ['floor', 'likes', 'importance'].includes(value?.manualSort)
            ? value.manualSort
            : defaults.manualSort,
        includeReplyAncestors: value?.includeReplyAncestors === true,
    };
}

export function normalizePageContextSelectionForAdapter(adapter, value = {}) {
    if (adapter === 'chatgpt') return normalizeChatGptPageContextSelection(value);
    if (adapter === 'discourse') return normalizeDiscoursePageContextSelection(value);
    return null;
}

export function normalizePageContextSelectionPreferences(value = {}) {
    return {
        chatgpt: normalizeChatGptPageContextSelection(value?.chatgpt),
        discourse: normalizeDiscoursePageContextSelection(value?.discourse),
    };
}

export function getPageContextAdapterForUrl(value = '') {
    try {
        const url = value instanceof URL ? value : new URL(String(value));
        if (url.hostname === 'chatgpt.com' || url.hostname === 'chat.openai.com') {
            return 'chatgpt';
        }
        if (['linux.do', 'connect.linux.do', 'idcflare.com'].includes(url.hostname)) {
            return 'discourse';
        }
    } catch {
        return null;
    }
    return null;
}

export function getRememberedPageContextSelection(preferences, adapter) {
    const normalized = normalizePageContextSelectionPreferences(preferences);
    const selection = normalized[adapter];
    return selection ? { ...selection, unitIds: [...selection.unitIds] } : null;
}

export function updatePageContextSelectionPreference(preferences, adapter, selection) {
    const normalized = normalizePageContextSelectionPreferences(preferences);
    let next = normalizePageContextSelectionForAdapter(adapter, selection);
    if (!next) return normalized;
    // Manual item IDs belong to one conversation/topic and are not portable
    // across pages of the same adapter type. Keep safe adapter defaults instead.
    if (next.mode === 'manual') {
        next = normalizePageContextSelectionForAdapter(
            adapter,
            DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES[adapter]
        );
    }
    return {
        ...normalized,
        [adapter]: next,
    };
}
