// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

async function installRegistry() {
    vi.resetModules();
    delete window.GeminiPageAdapters;
    await import('./index.js');
    return window.GeminiPageAdapters;
}

describe('page adapter registry', () => {
    beforeEach(() => {
        delete window.GeminiChatGptPageAdapter;
        delete window.GeminiDiscourseTopicPageAdapter;
        document.body.innerHTML = '<main>Generic page</main>';
    });

    it('uses a matching site adapter before the generic body reader', async () => {
        window.GeminiChatGptPageAdapter = {
            matches: vi.fn(() => true),
            extract: vi.fn(async () => ({ content: '# ChatGPT Conversation', adapter: 'chatgpt' })),
        };
        const registry = await installRegistry();

        await expect(registry.extract()).resolves.toEqual({
            content: '# ChatGPT Conversation',
            adapter: 'chatgpt',
        });
        expect(window.GeminiChatGptPageAdapter.extract).toHaveBeenCalledTimes(1);
    });

    it('uses the Discourse adapter for a matching topic page', async () => {
        window.GeminiDiscourseTopicPageAdapter = {
            matches: vi.fn(() => true),
            extract: vi.fn(async () => ({ content: '# LinuxDo Topic', adapter: 'discourse' })),
        };
        const registry = await installRegistry();

        await expect(registry.extract()).resolves.toEqual({
            content: '# LinuxDo Topic',
            adapter: 'discourse',
        });
        expect(window.GeminiDiscourseTopicPageAdapter.extract).toHaveBeenCalledTimes(1);
    });

    it('keeps the existing body text path for ordinary websites', async () => {
        const registry = await installRegistry();
        const result = await registry.extract();

        expect(result.adapter).toBe('generic');
        expect(result.content).toContain('Generic page');
        expect(result.assets).toEqual([]);
    });
});
