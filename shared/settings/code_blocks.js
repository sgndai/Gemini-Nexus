export const HTML_CODE_BLOCK_VIEW_STORAGE_KEY = 'geminiHtmlCodeBlockView';
export const CODE_BLOCK_WRAP_STORAGE_KEY = 'geminiCodeBlockWrapEnabled';

export const DEFAULT_HTML_CODE_BLOCK_VIEW = 'source';
export const DEFAULT_CODE_BLOCK_WRAP_ENABLED = false;

let runtimePreferences = {
    htmlView: DEFAULT_HTML_CODE_BLOCK_VIEW,
    wrapEnabled: DEFAULT_CODE_BLOCK_WRAP_ENABLED,
};

export function normalizeHtmlCodeBlockView(value) {
    return value === 'render' ? 'render' : DEFAULT_HTML_CODE_BLOCK_VIEW;
}

export function normalizeCodeBlockPreferences(value = {}) {
    return {
        htmlView: normalizeHtmlCodeBlockView(value.htmlView),
        wrapEnabled: value.wrapEnabled === true,
    };
}

export function getRuntimeCodeBlockPreferences() {
    return { ...runtimePreferences };
}

export function setRuntimeCodeBlockPreferences(value = {}) {
    runtimePreferences = normalizeCodeBlockPreferences(value);
    return getRuntimeCodeBlockPreferences();
}

export function createCodeBlockPreferencesFromStorage(storageData = {}) {
    return normalizeCodeBlockPreferences({
        htmlView: storageData[HTML_CODE_BLOCK_VIEW_STORAGE_KEY],
        wrapEnabled: storageData[CODE_BLOCK_WRAP_STORAGE_KEY],
    });
}
