import { describe, expect, it } from 'vitest';
import {
    createCodeBlockPreferencesFromStorage,
    normalizeCodeBlockPreferences,
    setRuntimeCodeBlockPreferences,
} from './code_blocks.js';

describe('code block preferences', () => {
    it('normalizes invalid stored values to safe defaults', () => {
        expect(normalizeCodeBlockPreferences({ htmlView: 'invalid', wrapEnabled: 1 })).toEqual({
            htmlView: 'source',
            wrapEnabled: false,
        });
    });

    it('restores the supported values from storage', () => {
        expect(
            createCodeBlockPreferencesFromStorage({
                geminiHtmlCodeBlockView: 'render',
                geminiCodeBlockWrapEnabled: true,
            })
        ).toEqual({ htmlView: 'render', wrapEnabled: true });
    });

    it('keeps a runtime copy for Markdown rendering', () => {
        expect(setRuntimeCodeBlockPreferences({ htmlView: 'render', wrapEnabled: true })).toEqual({
            htmlView: 'render',
            wrapEnabled: true,
        });
    });
});
