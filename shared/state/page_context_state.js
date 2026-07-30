export const PAGE_CONTEXT_STATUS = Object.freeze({
    DISABLED: 'disabled',
    READING: 'reading',
    READY: 'ready',
    STALE: 'stale',
    FAILED: 'failed',
});

export const SEND_PREPARATION_STATUS = Object.freeze({
    IDLE: 'idle',
    PREPARING: 'preparing',
    WAITING_PAGE_CONTEXT: 'waiting-page-context',
    GENERATING: 'generating',
});

function normalizeTabId(value) {
    return Number.isInteger(value) && value > 0 ? value : null;
}

export function createPageContextState(overrides = {}) {
    return {
        enabled: false,
        status: PAGE_CONTEXT_STATUS.DISABLED,
        requestId: null,
        sourceTabId: null,
        sourceUrl: '',
        sourceTitle: '',
        adapter: null,
        selection: null,
        units: [],
        snapshotKey: null,
        sourceRevision: 0,
        characterCount: 0,
        metadata: null,
        diagnostics: null,
        error: null,
        ...overrides,
        sourceTabId: normalizeTabId(overrides.sourceTabId),
    };
}

export function createSendPreparationState(overrides = {}) {
    return {
        status: SEND_PREPARATION_STATUS.IDLE,
        requestId: null,
        sessionId: null,
        tabId: null,
        queuedAt: null,
        error: null,
        ...overrides,
    };
}

export function isCurrentPageContextResponse(state, payload) {
    if (!state?.enabled || !payload || typeof payload !== 'object') return false;

    if (state.requestId && payload.requestId !== state.requestId) return false;

    const sourceTabId = normalizeTabId(state.sourceTabId);
    const responseTabId = normalizeTabId(payload.tabId);

    if (sourceTabId && responseTabId && sourceTabId !== responseTabId) return false;

    return true;
}
