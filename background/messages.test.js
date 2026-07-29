import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardPageContextInvalidation } from './messages.js';

describe('page-context invalidation forwarding', () => {
    beforeEach(() => {
        globalThis.chrome = {
            runtime: {
                sendMessage: vi.fn(async () => undefined),
            },
        };
    });

    it('rebroadcasts a content-script invalidation with the source tab id', () => {
        const handled = forwardPageContextInvalidation(
            {
                action: 'CONTENT_PAGE_CONTEXT_INVALIDATED',
                adapter: 'chatgpt',
                conversationId: 'conversation-1',
                reason: 'conversation-mutation',
            },
            { tab: { id: 77 } }
        );

        expect(handled).toBe(true);
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'PAGE_CONTEXT_INVALIDATED',
            adapter: 'chatgpt',
            conversationId: 'conversation-1',
            reason: 'conversation-mutation',
            tabId: 77,
        });
    });

    it('ignores unrelated runtime messages', () => {
        expect(forwardPageContextInvalidation({ action: 'OTHER' }, {})).toBe(false);
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
});
