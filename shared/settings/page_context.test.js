import { describe, expect, it } from 'vitest';
import {
    DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES,
    getPageContextAdapterForUrl,
    normalizePageContextSelectionPreferences,
    updatePageContextSelectionPreference,
} from './page_context.js';

describe('page context selection preferences', () => {
    it('uses adapter-specific defaults', () => {
        expect(normalizePageContextSelectionPreferences()).toEqual({
            chatgpt: expect.objectContaining({ mode: 'recent', count: 10 }),
            discourse: expect.objectContaining({ mode: 'top-liked', count: 30 }),
        });
    });

    it('recognizes ChatGPT and supported Discourse URLs', () => {
        expect(getPageContextAdapterForUrl('https://chatgpt.com/c/abc')).toBe('chatgpt');
        expect(
            getPageContextAdapterForUrl(
                'https://chatgpt.com/g/g-p-project/c/6a1b377b-b044-83a9-b762-de680e95cb15'
            )
        ).toBe('chatgpt');
        expect(getPageContextAdapterForUrl('https://linux.do/t/example/123')).toBe('discourse');
        expect(getPageContextAdapterForUrl('https://example.com/')).toBeNull();
    });

    it('remembers portable range settings but not page-specific manual IDs', () => {
        const withRange = updatePageContextSelectionPreference(null, 'chatgpt', {
            mode: 'recent',
            count: 6,
            roleMode: 'user-only',
        });
        expect(withRange.chatgpt).toEqual(
            expect.objectContaining({ mode: 'recent', count: 6, roleMode: 'user-only' })
        );

        const withManual = updatePageContextSelectionPreference(withRange, 'chatgpt', {
            mode: 'manual',
            unitIds: ['round-42'],
        });
        expect(withManual.chatgpt).toEqual(
            expect.objectContaining(DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES.chatgpt)
        );
    });
});
