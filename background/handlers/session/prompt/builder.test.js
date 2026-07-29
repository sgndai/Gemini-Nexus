import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveTabContentDetails } from '../active_tab_content.js';
import { PromptBuilder } from './builder.js';

vi.mock('../active_tab_content.js', () => ({
    formatPageContextInstruction: vi.fn((content) => `Webpage Context:\n${String(content || '')}`),
    getActiveTabContentDetails: vi.fn(),
}));

describe('PromptBuilder', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('preserves caller-provided system instructions', async () => {
        const builder = new PromptBuilder(null, null);

        const result = await builder.build({
            text: 'Make this visual',
            systemInstruction: '[Live Artifacts Inline Protocol - zh]\nReturn HTML.',
        });

        expect(result).toEqual(
            expect.objectContaining({
                userPrompt: 'Make this visual',
                systemInstruction: expect.stringContaining(
                    '[Live Artifacts Inline Protocol - zh]\nReturn HTML.'
                ),
            })
        );
    });

    it('force-refreshes page context for every new build', async () => {
        getActiveTabContentDetails.mockResolvedValue({
            content: 'Latest ChatGPT messages',
            adapter: 'chatgpt',
            metadata: { totalQuestionAnswerRoundCount: 12 },
            selection: { mode: 'recent', count: 10 },
            assets: [],
        });
        const controlManager = { getTargetTabId: vi.fn(() => 42) };
        const builder = new PromptBuilder(controlManager, null);

        const result = await builder.build({
            text: 'Continue',
            includePageContext: true,
            pageContextSelection: { mode: 'recent', count: 10 },
        });

        expect(getActiveTabContentDetails).toHaveBeenCalledWith(42, {
            selection: { mode: 'recent', count: 10 },
            forceRefresh: true,
        });
        expect(result.systemInstruction).toContain('Latest ChatGPT messages');
    });
});
