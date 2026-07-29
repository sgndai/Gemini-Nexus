// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://chatgpt.com/"}

import { beforeEach, describe, expect, it, vi } from 'vitest';

async function installAdapter() {
    vi.resetModules();
    delete window.GeminiChatGptPageAdapter;
    await import('./chatgpt.js');
    return window.GeminiChatGptPageAdapter;
}

function createConversation() {
    return {
        id: 'conversation-1',
        title: 'Adapter test',
        current_node: 'assistant-current',
        mapping: {
            root: {
                parent: null,
                children: ['user-1'],
                message: {
                    id: 'root-message',
                    author: { role: 'system' },
                    content: { content_type: 'text', parts: ['hidden'] },
                },
            },
            'user-1': {
                parent: 'root',
                children: ['assistant-old', 'assistant-current'],
                message: {
                    id: 'user-message',
                    author: { role: 'user' },
                    content: {
                        content_type: 'multimodal_text',
                        parts: [
                            'Read this image.',
                            {
                                content_type: 'image_asset_pointer',
                                asset_pointer: 'file-service://file-image-1',
                                size_bytes: 1234,
                            },
                        ],
                    },
                },
            },
            'assistant-old': {
                parent: 'user-1',
                children: [],
                message: {
                    id: 'assistant-old-message',
                    create_time: 1,
                    author: { role: 'assistant' },
                    content: { content_type: 'text', parts: ['Old branch'] },
                },
            },
            'assistant-current': {
                parent: 'user-1',
                children: [],
                message: {
                    id: 'assistant-current-message',
                    create_time: 2,
                    author: { role: 'assistant' },
                    content: {
                        content_type: 'text',
                        parts: ['Current branch response.'],
                    },
                    metadata: {
                        attachments: [
                            {
                                id: 'file-doc-1',
                                name: 'notes.pdf',
                                mime_type: 'application/pdf',
                                size: 4567,
                            },
                        ],
                    },
                },
            },
        },
    };
}

function createMultiRoundConversation(roundCount = 12) {
    const mapping = {};
    let parent = null;
    let currentNode = null;
    for (let index = 1; index <= roundCount; index += 1) {
        const userId = `user-${index}`;
        const assistantId = `assistant-${index}`;
        mapping[userId] = {
            parent,
            children: [assistantId],
            message: {
                id: `user-message-${index}`,
                create_time: index * 2 - 1,
                author: { role: 'user' },
                content: { content_type: 'text', parts: [`Question ${index}`] },
            },
        };
        mapping[assistantId] = {
            parent: userId,
            children: index < roundCount ? [`user-${index + 1}`] : [],
            message: {
                id: `assistant-message-${index}`,
                create_time: index * 2,
                author: { role: 'assistant' },
                content: { content_type: 'text', parts: [`Answer ${index}`] },
            },
        };
        parent = assistantId;
        currentNode = assistantId;
    }
    return {
        id: 'conversation-many',
        title: 'Many rounds',
        current_node: currentNode,
        mapping,
    };
}

describe('ChatGPT page adapter', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
        window.history.replaceState({}, '', '/');
        delete globalThis.chrome;
    });

    it('extracts the current mapping branch without mixing regenerated alternatives', async () => {
        const adapter = await installAdapter();
        const conversation = createConversation();

        const trace = adapter.traceConversationBranch(conversation);
        const messages = adapter.linearizeConversation(conversation);
        const result = adapter.conversationToMarkdown(conversation, conversation.id);

        expect(trace.visitedNodeCount).toBe(3);
        expect(trace.branchMessages).toHaveLength(3);
        expect(messages.map((message) => message.id)).toEqual([
            'user-message',
            'assistant-current-message',
        ]);
        expect(result.markdown).toContain('### User');
        expect(result.markdown).toContain('### Assistant');
        expect(result.markdown).toContain('Current branch response.');
        expect(result.markdown).not.toContain('Old branch');
    });

    it('collects image and file metadata without downloading attachments', async () => {
        const adapter = await installAdapter();
        const result = adapter.conversationToMarkdown(createConversation(), 'conversation-1');

        expect(result.assets).toEqual([
            expect.objectContaining({
                fileId: 'file-image-1',
                kind: 'image',
                messageId: 'user-message',
            }),
            expect.objectContaining({
                fileId: 'file-doc-1',
                kind: 'file',
                name: 'notes.pdf',
                messageId: 'assistant-current-message',
            }),
        ]);
        expect(result.markdown).toContain('[ChatGPT image attachment: file-image-1]');
        expect(result.markdown).toContain('[ChatGPT file attachment: notes.pdf]');
    });

    it('recognizes supported ChatGPT conversation URLs', async () => {
        const adapter = await installAdapter();

        expect(adapter.matches('https://chatgpt.com/c/12345678-abcd')).toBe(true);
        expect(adapter.matches('https://chat.openai.com/c/12345678-abcd')).toBe(true);
        expect(adapter.extractConversationId('https://chatgpt.com/c/12345678-abcd')).toBe(
            '12345678-abcd'
        );
        expect(
            adapter.extractConversationId(
                'https://chatgpt.com/g/g-p-6a149f1212e481918bbf3d721f3bc6e2/c/6a1b377b-b044-83a9-b762-de680e95cb15'
            )
        ).toBe('6a1b377b-b044-83a9-b762-de680e95cb15');
        expect(
            adapter.extractConversationId('https://chatgpt.com/g/g-example/c/12345678-abcd')
        ).toBe('12345678-abcd');
        expect(adapter.extractConversationId('https://chatgpt.com/g/g-example')).toBeNull();
        expect(adapter.matches('https://example.com/c/12345678-abcd')).toBe(false);
    });

    it('selects the recent ten question-answer rounds by default semantics', async () => {
        const adapter = await installAdapter();
        const conversation = createMultiRoundConversation(12);
        const result = adapter.conversationToMarkdown(conversation, conversation.id, {
            selection: { mode: 'recent', count: 10, roleMode: 'all' },
        });

        expect(result.rounds).toHaveLength(12);
        expect(result.selectedRounds).toHaveLength(10);
        expect(result.messages).toHaveLength(20);
        expect(result.markdown).not.toMatch(/Question 1(?:\n|$)/);
        expect(result.markdown).toContain('Question 3');
        expect(result.markdown).toContain('Answer 12');
        expect(result.selection).toEqual(
            expect.objectContaining({ mode: 'recent', count: 10, roleMode: 'all' })
        );
    });

    it('keeps the requested count for a shorter conversation', async () => {
        const adapter = await installAdapter();
        const conversation = createMultiRoundConversation(6);
        const result = adapter.conversationToMarkdown(conversation, conversation.id, {
            selection: { mode: 'recent', count: 10, roleMode: 'all' },
        });

        expect(result.selectedRounds).toHaveLength(6);
        expect(result.selection).toEqual(
            expect.objectContaining({ mode: 'recent', count: 10, roleMode: 'all' })
        );
    });

    it('bypasses a cached conversation when forceRefresh is requested', async () => {
        const conversationId = '12345678-abcd';
        window.history.replaceState({}, '', `/c/${conversationId}`);
        const firstConversation = createMultiRoundConversation(1);
        firstConversation.id = conversationId;
        firstConversation.title = 'First snapshot';
        const secondConversation = createMultiRoundConversation(2);
        secondConversation.id = conversationId;
        secondConversation.title = 'Second snapshot';
        const conversations = [firstConversation, secondConversation];
        let conversationRequestCount = 0;
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url) => ({
                ok: true,
                headers: new Headers(),
                json: async () => {
                    if (String(url).includes('/api/auth/session')) {
                        return { accessToken: 'token' };
                    }
                    const result = conversations[Math.min(conversationRequestCount, 1)];
                    conversationRequestCount += 1;
                    return result;
                },
            }))
        );
        const adapter = await installAdapter();

        const first = await adapter.extract({
            selection: { mode: 'recent', count: 10 },
        });
        const cached = await adapter.extract({
            selection: { mode: 'recent', count: 10 },
        });
        const refreshed = await adapter.extract({
            selection: { mode: 'recent', count: 10 },
            forceRefresh: true,
        });

        expect(first.metadata.totalQuestionAnswerRoundCount).toBe(1);
        expect(cached.metadata.totalQuestionAnswerRoundCount).toBe(1);
        expect(refreshed.metadata.totalQuestionAnswerRoundCount).toBe(2);
        expect(conversationRequestCount).toBe(2);
    });

    it('notifies the extension when visible conversation text changes', async () => {
        vi.useFakeTimers();
        try {
            const conversationId = '12345678-abcd';
            window.history.replaceState({}, '', `/c/${conversationId}`);
            globalThis.chrome = {
                runtime: {
                    sendMessage: vi.fn(async () => ({ status: 'forwarded' })),
                },
            };
            vi.stubGlobal(
                'fetch',
                vi.fn(async (url) => ({
                    ok: true,
                    headers: new Headers(),
                    json: async () =>
                        String(url).includes('/api/auth/session')
                            ? { accessToken: 'token' }
                            : { ...createMultiRoundConversation(1), id: conversationId },
                }))
            );
            document.body.innerHTML = `
                <article data-testid="conversation-turn-1">
                    <div data-message-author-role="assistant">Old text</div>
                </article>`;
            const adapter = await installAdapter();
            await adapter.extract({ forceRefresh: true });

            document.querySelector('[data-message-author-role]').textContent = 'New text';
            await Promise.resolve();
            await vi.runAllTimersAsync();

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'CONTENT_PAGE_CONTEXT_INVALIDATED',
                    adapter: 'chatgpt',
                    conversationId,
                })
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it('supports manual round selection and user-only rendering', async () => {
        const adapter = await installAdapter();
        const conversation = createMultiRoundConversation(3);
        const all = adapter.conversationToMarkdown(conversation, conversation.id);
        const targetId = all.units[1].id;
        const result = adapter.conversationToMarkdown(conversation, conversation.id, {
            selection: {
                mode: 'manual',
                unitIds: [targetId],
                roleMode: 'user-only',
            },
        });

        expect(result.selectedRounds).toHaveLength(1);
        expect(result.messages).toHaveLength(1);
        expect(result.markdown).toContain('Question 2');
        expect(result.markdown).not.toContain('Answer 2');
    });
});
