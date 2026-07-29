import { describe, expect, it, vi } from 'vitest';

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

import {
    createModelOptions,
    getDefaultChatRoute,
    resolveAvailableChatRoute,
} from './model_options.js';

function createSettings(overrides = {}) {
    return {
        provider: 'web',
        selectedModel: 'fbb127bbb056c959',
        apiKey: 'gemini-key',
        officialModel: 'gemini-a, gemini-b',
        openaiBaseUrl: 'https://example.test/v1',
        openaiApiKey: 'openai-key',
        openaiModel: 'custom-a, custom-b',
        openaiSelectedModel: 'custom-b',
        dedicatedApiProviders: {
            openai_official: {
                provider: 'openai_official',
                apiKey: 'oa-key',
                model: 'gpt-a, gpt-b',
                selectedModel: 'gpt-b',
            },
            deepseek: {
                provider: 'deepseek',
                apiKey: '',
                model: 'deepseek-chat',
            },
        },
        ...overrides,
    };
}

describe('cross-provider model options', () => {
    it('includes every configured provider with separate provider and model fields', () => {
        const options = createModelOptions(createSettings());

        expect(options).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ provider: 'web', model: 'fbb127bbb056c959' }),
                expect.objectContaining({ provider: 'official', model: 'gemini-a' }),
                expect.objectContaining({ provider: 'openai', model: 'custom-b' }),
                expect.objectContaining({ provider: 'openai_official', model: 'gpt-b' }),
            ])
        );
        expect(options.some((option) => option.provider === 'deepseek')).toBe(false);
    });

    it('does not append deleted or unconfigured historical routes', () => {
        const options = createModelOptions(createSettings());

        expect(
            options.some(
                (option) => option.provider === 'deepseek' && option.model === 'deepseek-chat'
            )
        ).toBe(false);
    });

    it('hides OpenAI-compatible providers whose model list has been emptied', () => {
        const options = createModelOptions(createSettings({ openaiModel: '' }));

        expect(options.some((option) => option.provider === 'openai')).toBe(false);
    });

    it('falls back to another model from the same provider after deletion', () => {
        const route = resolveAvailableChatRoute(createSettings(), {
            provider: 'openai',
            model: 'deleted-model',
        });

        expect(route).toEqual({ provider: 'openai', model: 'custom-b' });
    });

    it('falls back to the global default provider when the old provider is unavailable', () => {
        const route = resolveAvailableChatRoute(createSettings(), {
            provider: 'deepseek',
            model: 'deepseek-chat',
        });

        expect(route).toEqual({ provider: 'web', model: 'fbb127bbb056c959' });
    });

    it('uses the global provider only as the new-chat default route', () => {
        expect(
            getDefaultChatRoute(
                createSettings({ provider: 'openai', openaiSelectedModel: 'custom-b' })
            )
        ).toEqual({ provider: 'openai', model: 'custom-b' });
    });
});
