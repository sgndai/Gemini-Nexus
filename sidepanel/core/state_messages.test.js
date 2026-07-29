import { describe, expect, it } from 'vitest';
import {
    createInitialRestoreMessages,
    createLocalStorageRestoreMessages,
} from './state_messages.js';

describe('code block preference restore messages', () => {
    it('restores code block preferences before sessions are rendered', () => {
        const messages = createInitialRestoreMessages(
            {
                geminiHtmlCodeBlockView: 'render',
                geminiCodeBlockWrapEnabled: true,
            },
            { theme: 'dark', language: 'zh', appVersion: 'v5.1.0' }
        );

        expect(messages.beforeTabContext).toContainEqual({
            action: 'RESTORE_CODE_BLOCK_PREFERENCES',
            payload: { htmlView: 'render', wrapEnabled: true },
        });
    });

    it('broadcasts storage changes for either preference key', () => {
        const messages = createLocalStorageRestoreMessages(
            {
                geminiHtmlCodeBlockView: 'source',
                geminiCodeBlockWrapEnabled: true,
            },
            ['geminiCodeBlockWrapEnabled']
        );

        expect(messages).toContainEqual({
            action: 'RESTORE_CODE_BLOCK_PREFERENCES',
            payload: { htmlView: 'source', wrapEnabled: true },
        });
    });
});

describe('page context selection preference restore messages', () => {
    it('restores adapter defaults and stored ranges before tab context', () => {
        const messages = createInitialRestoreMessages(
            {
                geminiPageContextSelectionPreferences: {
                    chatgpt: { mode: 'recent', count: 7, roleMode: 'all' },
                    discourse: { mode: 'top-liked', count: 12 },
                },
            },
            { theme: 'dark', language: 'zh', appVersion: 'v5.1.0.2' }
        );

        expect(messages.beforeTabContext).toContainEqual({
            action: 'RESTORE_PAGE_CONTEXT_SELECTION_PREFERENCES',
            payload: {
                chatgpt: expect.objectContaining({ mode: 'recent', count: 7 }),
                discourse: expect.objectContaining({ mode: 'top-liked', count: 12 }),
            },
        });
    });

    it('broadcasts storage changes for page context preferences', () => {
        const messages = createLocalStorageRestoreMessages(
            {
                geminiPageContextSelectionPreferences: {
                    chatgpt: { mode: 'all' },
                },
            },
            ['geminiPageContextSelectionPreferences']
        );

        expect(messages).toContainEqual({
            action: 'RESTORE_PAGE_CONTEXT_SELECTION_PREFERENCES',
            payload: expect.objectContaining({
                chatgpt: expect.objectContaining({ mode: 'all' }),
            }),
        });
    });
});
