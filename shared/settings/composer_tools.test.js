import { describe, expect, it } from 'vitest';
import {
    COMPOSER_CAPTURE_ACTION_IDS,
    COMPOSER_TOOL_IDS,
    DEFAULT_COMPOSER_TOOL_LAYOUT,
    getComposerCaptureActionState,
    normalizeComposerToolLayout,
} from './composer_tools.js';

describe('composer tool layout', () => {
    it('uses the default layout when nothing is stored', () => {
        expect(normalizeComposerToolLayout(null)).toEqual({
            version: 1,
            primary: [...DEFAULT_COMPOSER_TOOL_LAYOUT.primary],
            more: [...DEFAULT_COMPOSER_TOOL_LAYOUT.more],
        });
        expect(getComposerCaptureActionState(null)).toEqual({
            order: [...COMPOSER_CAPTURE_ACTION_IDS],
            enabled: [...COMPOSER_CAPTURE_ACTION_IDS],
        });
    });

    it('deduplicates tools and preserves an explicitly empty primary area', () => {
        const result = normalizeComposerToolLayout({
            primary: [],
            more: ['presets', 'page', 'presets'],
        });
        expect(result.primary).toEqual([]);
        expect(new Set([...result.primary, ...result.more])).toEqual(new Set(COMPOSER_TOOL_IDS));
        expect(result.more.filter((id) => id === 'presets')).toHaveLength(1);
    });

    it('normalizes capture child order and enabled actions', () => {
        const result = normalizeComposerToolLayout({
            primary: ['capture'],
            more: ['page'],
            captureActionOrder: ['snip', 'ocr', 'snip', 'unknown'],
            captureActions: ['snip'],
        });
        expect(result.captureActionOrder).toEqual(['snip', 'ocr', 'screenshot_translate']);
        expect(result.captureActions).toEqual(['snip']);
    });
});
