import { describe, expect, it, vi } from 'vitest';
import { applyPreparedPromptSnapshot, createPreparedPromptSnapshot } from './prepared_preview.js';

function createRequest(overrides = {}) {
    return {
        action: 'PREVIEW_PROMPT',
        text: 'Analyze the page',
        files: [
            {
                name: 'notes.txt',
                type: 'text/plain',
                delivery: 'text',
                textContent: 'hello',
            },
        ],
        provider: 'openai',
        model: 'gpt-5',
        systemInstruction: 'Preset instruction',
        includePageContext: true,
        pageContextSelection: { mode: 'recent', count: 10 },
        contextMode: 'summary',
        contextRecentTurns: 10,
        enableBrowserControl: false,
        liveArtifactsEnabled: false,
        enableMcpTools: false,
        mcpServers: [],
        webThinkingLevel: null,
        historyOverride: [{ role: 'user', text: 'Earlier question' }],
        ...overrides,
    };
}

describe('prepared prompt preview snapshots', () => {
    it('reuses the reviewed system/page snapshot and pre-send history', () => {
        const request = createRequest();
        const snapshot = createPreparedPromptSnapshot(request, {
            userPrompt: request.text,
            systemInstruction: 'Preset instruction\n\n[Webpage context]\nFrozen source',
            systemSections: [
                { kind: 'system', label: 'Preset', text: 'Preset instruction' },
                { kind: 'page-context', label: 'Page', text: 'Frozen source' },
            ],
        });

        const prepared = applyPreparedPromptSnapshot({
            ...request,
            action: 'SEND_PROMPT',
            preparedPromptSnapshot: snapshot,
            sessionId: 'created-after-preview',
        });

        expect(prepared.buildResult.systemInstruction).toContain('Frozen source');
        expect(prepared.request.historyOverride).toEqual(request.historyOverride);
        expect(prepared.request.preparedPromptSnapshot).toBeUndefined();
        expect(prepared.request.sessionId).toBe('created-after-preview');
    });

    it('rejects a changed message, attachment, or request route', () => {
        const request = createRequest();
        const snapshot = createPreparedPromptSnapshot(request, {
            userPrompt: request.text,
            systemInstruction: 'Frozen',
            systemSections: [],
        });

        expect(() =>
            applyPreparedPromptSnapshot({
                ...request,
                text: 'Changed',
                preparedPromptSnapshot: snapshot,
            })
        ).toThrow(/message changed/i);
        expect(() =>
            applyPreparedPromptSnapshot({
                ...request,
                files: [],
                preparedPromptSnapshot: snapshot,
            })
        ).toThrow(/attachments changed/i);
        expect(() =>
            applyPreparedPromptSnapshot({
                ...request,
                model: 'gpt-5-mini',
                preparedPromptSnapshot: snapshot,
            })
        ).toThrow(/settings changed/i);
    });

    it('rejects previews older than ten minutes', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date('2026-07-29T12:00:00Z'));
            const request = createRequest();
            const snapshot = createPreparedPromptSnapshot(request, {
                userPrompt: request.text,
                systemInstruction: 'Frozen',
                systemSections: [],
            });
            vi.setSystemTime(new Date('2026-07-29T12:11:00Z'));

            expect(() =>
                applyPreparedPromptSnapshot({
                    ...request,
                    preparedPromptSnapshot: snapshot,
                })
            ).toThrow(/expired/i);
        } finally {
            vi.useRealTimers();
        }
    });
});
