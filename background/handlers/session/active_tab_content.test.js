import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    formatPageContextInstruction,
    getActiveTabContent,
    getActiveTabContentDetails,
} from './active_tab_content.js';

describe('active tab page content', () => {
    beforeEach(() => {
        globalThis.chrome = {
            tabs: {
                get: vi.fn(),
                query: vi.fn(),
                sendMessage: vi.fn(),
            },
            scripting: {
                executeScript: vi.fn(),
            },
        };
    });

    it('preserves adapter metadata while keeping the string-only compatibility API', async () => {
        chrome.tabs.get.mockResolvedValue({ id: 7, url: 'https://chatgpt.com/c/12345678-abcd' });
        chrome.tabs.sendMessage.mockResolvedValue({
            content: '# ChatGPT Conversation',
            adapter: 'chatgpt',
            metadata: { messageCount: 4 },
            assets: [{ fileId: 'file-1' }],
            complete: true,
            units: [{ id: 'round-1' }],
            selection: { mode: 'recent', count: 10 },
            snapshotKey: 'snapshot-1',
        });

        await expect(
            getActiveTabContentDetails(7, {
                selection: { mode: 'recent', count: 10 },
                forceRefresh: true,
            })
        ).resolves.toEqual({
            content: '# ChatGPT Conversation',
            adapter: 'chatgpt',
            metadata: { messageCount: 4 },
            assets: [{ fileId: 'file-1' }],
            complete: true,
            units: [{ id: 'round-1' }],
            selection: { mode: 'recent', count: 10 },
            snapshotKey: 'snapshot-1',
        });
        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(7, {
            action: 'GET_PAGE_CONTENT',
            selection: { mode: 'recent', count: 10 },
            forceRefresh: true,
        });
        await expect(getActiveTabContent(7)).resolves.toBe('# ChatGPT Conversation');
    });

    it('does not silently fall back to visible DOM text when the ChatGPT reader is missing', async () => {
        chrome.tabs.get.mockResolvedValue({ id: 7, url: 'https://chatgpt.com/c/12345678-abcd' });
        chrome.tabs.sendMessage.mockRejectedValue(new Error('No receiver'));

        await expect(getActiveTabContentDetails(7)).rejects.toThrow(
            'Refresh the ChatGPT tab and try again'
        );
        expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    });

    it('does not silently fall back to partial DOM text when the Discourse reader is missing', async () => {
        chrome.tabs.get.mockResolvedValue({ id: 9, url: 'https://linux.do/t/example/123' });
        chrome.tabs.sendMessage.mockRejectedValue(new Error('No receiver'));

        await expect(getActiveTabContentDetails(9)).rejects.toThrow(
            'Refresh the topic tab and try again'
        );
        expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    });

    it('uses a fence longer than code fences contained in structured Markdown', () => {
        const instruction = formatPageContextInstruction('```js\nconst x = 1;\n```');

        expect(instruction).toContain('````text');
        expect(instruction).toContain('```js\nconst x = 1;\n```');
        expect(instruction.endsWith('````')).toBe(true);
    });
});
