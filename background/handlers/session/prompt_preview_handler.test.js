import { describe, expect, it, vi } from 'vitest';
import { PromptPreviewHandler } from './prompt_preview_handler.js';

describe('PromptPreviewHandler', () => {
    it('builds a provider preview and returns the exact prepared prompt snapshot', async () => {
        const sessionManager = {
            buildPromptPreview: vi.fn(async (request, sections) => ({
                provider: request.provider,
                model: request.model,
                systemSections: sections,
                readableText: 'preview',
                rawJson: '{}',
            })),
        };
        const handler = new PromptPreviewHandler(sessionManager, null, null);
        handler.builder.build = vi.fn(async () => ({
            userPrompt: 'Analyze this page',
            systemInstruction: 'Preset\n\nFrozen page source',
            systemSections: [
                { kind: 'system', label: 'Preset', text: 'Preset' },
                { kind: 'page-context', label: 'Page', text: 'Frozen page source' },
            ],
        }));
        const sendResponse = vi.fn();
        const request = {
            action: 'PREVIEW_PROMPT',
            requestId: 'preview-1',
            text: 'Analyze this page',
            files: [],
            provider: 'official',
            model: 'gemini-test',
            historyOverride: [{ role: 'user', text: 'Earlier' }],
        };

        expect(handler.handle(request, sendResponse)).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(sessionManager.buildPromptPreview).toHaveBeenCalledWith(
            expect.objectContaining({
                text: 'Analyze this page',
                systemInstruction: 'Preset\n\nFrozen page source',
            }),
            expect.arrayContaining([expect.objectContaining({ kind: 'page-context' })])
        );
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'PROMPT_PREVIEW_RESULT',
                requestId: 'preview-1',
                status: 'success',
                preview: expect.objectContaining({ readableText: 'preview' }),
                preparedPromptSnapshot: expect.objectContaining({
                    requestText: 'Analyze this page',
                    systemInstruction: 'Preset\n\nFrozen page source',
                    historyOverride: [{ role: 'user', text: 'Earlier' }],
                }),
            })
        );
    });
});
