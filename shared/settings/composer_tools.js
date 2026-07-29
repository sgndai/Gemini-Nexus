export const COMPOSER_TOOL_LAYOUT_STORAGE_KEY = 'geminiComposerToolLayout';

export const COMPOSER_TOOL_DEFINITIONS = Object.freeze([
    Object.freeze({ id: 'page', labelKey: 'pageContext', iconKey: 'PAGE_CONTEXT' }),
    Object.freeze({ id: 'control', labelKey: 'browserControl', iconKey: 'BROWSER_CONTROL' }),
    Object.freeze({ id: 'artifacts', labelKey: 'liveArtifacts', iconKey: 'ARTIFACTS' }),
    Object.freeze({
        id: 'presets',
        labelKey: 'systemPromptPresets',
        iconKey: 'PROMPT_PRESET',
        kind: 'submenu',
    }),
    Object.freeze({ id: 'quote', labelKey: 'quote', iconKey: 'QUOTE' }),
    Object.freeze({ id: 'screen', labelKey: 'screenCapture', iconKey: 'SCREEN_CAPTURE' }),
    Object.freeze({
        id: 'capture',
        labelKey: 'captureMenu',
        iconKey: 'SNIP',
        kind: 'group',
        children: Object.freeze(['ocr', 'screenshot_translate', 'snip']),
    }),
]);

export const COMPOSER_CAPTURE_ACTION_DEFINITIONS = Object.freeze([
    Object.freeze({ id: 'ocr', labelKey: 'ocrLabel', iconKey: 'OCR' }),
    Object.freeze({
        id: 'screenshot_translate',
        labelKey: 'screenshotTranslateLabel',
        iconKey: 'TRANSLATE',
    }),
    Object.freeze({ id: 'snip', labelKey: 'snipLabel', iconKey: 'CAPTURE_IMAGE' }),
]);

export const COMPOSER_TOOL_IDS = Object.freeze(
    COMPOSER_TOOL_DEFINITIONS.map((definition) => definition.id)
);

export const COMPOSER_CAPTURE_ACTION_IDS = Object.freeze(
    COMPOSER_CAPTURE_ACTION_DEFINITIONS.map((definition) => definition.id)
);

export const DEFAULT_COMPOSER_TOOL_LAYOUT = Object.freeze({
    version: 1,
    primary: Object.freeze(['page', 'control', 'artifacts', 'presets', 'capture']),
    more: Object.freeze(['quote', 'screen']),
});

function uniqueKnownIds(values, knownIds) {
    const known = new Set(knownIds);
    const seen = new Set();
    return (Array.isArray(values) ? values : [])
        .map((value) => String(value || '').trim())
        .filter((value) => known.has(value) && !seen.has(value) && seen.add(value));
}

export function getComposerToolDefinition(id) {
    return COMPOSER_TOOL_DEFINITIONS.find((definition) => definition.id === id) || null;
}

export function getComposerCaptureActionDefinition(id) {
    return COMPOSER_CAPTURE_ACTION_DEFINITIONS.find((definition) => definition.id === id) || null;
}

export function getComposerCaptureActionState(layout = null) {
    const order = uniqueKnownIds(layout?.captureActionOrder, COMPOSER_CAPTURE_ACTION_IDS);
    for (const id of COMPOSER_CAPTURE_ACTION_IDS) {
        if (!order.includes(id)) order.push(id);
    }

    const hasExplicitEnabled = Array.isArray(layout?.captureActions);
    const enabled = hasExplicitEnabled
        ? uniqueKnownIds(layout.captureActions, COMPOSER_CAPTURE_ACTION_IDS)
        : [...COMPOSER_CAPTURE_ACTION_IDS];

    return { order, enabled };
}

export function normalizeComposerToolLayout(value) {
    const hasStoredLayout = value && Array.isArray(value.primary) && Array.isArray(value.more);
    if (!hasStoredLayout) {
        return {
            version: 1,
            primary: [...DEFAULT_COMPOSER_TOOL_LAYOUT.primary],
            more: [...DEFAULT_COMPOSER_TOOL_LAYOUT.more],
        };
    }

    const primary = uniqueKnownIds(value.primary, COMPOSER_TOOL_IDS);
    const more = uniqueKnownIds(value.more, COMPOSER_TOOL_IDS).filter(
        (id) => !primary.includes(id)
    );
    const assigned = new Set([...primary, ...more]);

    for (const id of COMPOSER_TOOL_IDS) {
        if (!assigned.has(id)) more.push(id);
    }

    const normalized = { version: 1, primary, more };
    if (Array.isArray(value.captureActionOrder) || Array.isArray(value.captureActions)) {
        const capture = getComposerCaptureActionState(value);
        normalized.captureActionOrder = capture.order;
        normalized.captureActions = capture.enabled;
    }

    return normalized;
}
