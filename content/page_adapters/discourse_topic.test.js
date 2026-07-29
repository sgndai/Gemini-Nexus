// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

async function installAdapter() {
    vi.resetModules();
    delete window.GeminiDiscourseTopicPageAdapter;
    await import('./discourse_topic.js');
    return window.GeminiDiscourseTopicPageAdapter;
}

function createPosts() {
    return [
        {
            id: '1',
            postNumber: 1,
            username: 'op',
            name: 'OP',
            cooked: '<p>Main post</p>',
            plainText: 'Main post',
            likeCount: 0,
            reactionStats: [],
            reactionTotal: 0,
            boostCount: 0,
            replyToPostNumber: 0,
            replyToUsername: '',
            replyReceivedCount: 2,
            codeBlocks: [],
            imageCount: 0,
            polls: [],
            isOp: true,
            importanceScore: 12,
            importanceSignals: ['楼主/主楼'],
        },
        {
            id: '2',
            postNumber: 2,
            username: 'alice',
            name: 'Alice',
            cooked: '<p>Two likes</p>',
            plainText: 'Two likes',
            likeCount: 2,
            reactionStats: [],
            reactionTotal: 0,
            boostCount: 0,
            replyToPostNumber: 1,
            replyToUsername: 'op',
            replyReceivedCount: 0,
            codeBlocks: [],
            imageCount: 0,
            polls: [],
            isOp: false,
            importanceScore: 20,
            importanceSignals: ['👍2'],
        },
        {
            id: '3',
            postNumber: 3,
            username: 'bob',
            name: 'Bob',
            cooked: '<p>Five likes</p>',
            plainText: 'Five likes',
            likeCount: 5,
            reactionStats: [],
            reactionTotal: 0,
            boostCount: 1,
            replyToPostNumber: 2,
            replyToUsername: 'alice',
            replyReceivedCount: 0,
            codeBlocks: [],
            imageCount: 0,
            polls: [],
            isOp: false,
            importanceScore: 35,
            importanceSignals: ['👍5', '🚀1'],
        },
        {
            id: '4',
            postNumber: 4,
            username: 'carol',
            name: 'Carol',
            cooked: '<p>No likes</p>',
            plainText: 'No likes',
            likeCount: 0,
            reactionStats: [],
            reactionTotal: 0,
            boostCount: 0,
            replyToPostNumber: 0,
            replyToUsername: '',
            replyReceivedCount: 0,
            codeBlocks: [],
            imageCount: 0,
            polls: [],
            isOp: false,
            importanceScore: 1,
            importanceSignals: [],
        },
    ];
}

describe('Discourse topic page adapter', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        document.body.innerHTML = '';
    });

    it('recognizes supported LinuxDo and IDC Flare topic URLs', async () => {
        const adapter = await installAdapter();

        expect(adapter.matches('https://linux.do/t/example/123')).toBe(true);
        expect(adapter.matches('https://connect.linux.do/t/example/456')).toBe(true);
        expect(adapter.matches('https://idcflare.com/t/example/789')).toBe(true);
        expect(adapter.extractTopicId('https://linux.do/t/example/123/4')).toBe('123');
        expect(adapter.matches('https://example.com/t/example/123')).toBe(false);
    });

    it('defaults to the main post plus the highest-liked replies without zero-like fill', async () => {
        const adapter = await installAdapter();
        const posts = createPosts();
        const selection = adapter.normalizeSelection(null, posts);
        const selected = adapter.selectPosts(posts, selection);

        expect(selection).toEqual(expect.objectContaining({ mode: 'top-liked', count: 30 }));
        expect(selected.map((post) => post.postNumber)).toEqual([1, 2, 3]);
        expect(selected.some((post) => post.postNumber === 4)).toBe(false);
    });

    it('can include replied-to ancestors while preserving floor order', async () => {
        const adapter = await installAdapter();
        const posts = createPosts();
        const selection = adapter.normalizeSelection(
            {
                mode: 'manual',
                unitIds: ['post-3'],
                includeReplyAncestors: true,
            },
            posts
        );
        const selected = adapter.selectPosts(posts, selection);

        expect(selected.map((post) => post.postNumber)).toEqual([1, 2, 3]);
    });

    it('renders selected posts in floor order with reply and reaction metadata', async () => {
        const adapter = await installAdapter();
        const snapshot = {
            topic: {
                topicId: '123',
                title: 'Topic title',
                siteName: 'LinuxDo',
                url: 'https://linux.do/t/example/123',
                category: 'General',
                tags: ['ai'],
                opUsername: 'op',
            },
            posts: createPosts(),
        };
        const result = adapter.topicToMarkdown(snapshot, {
            mode: 'manual',
            unitIds: ['post-3', 'post-1'],
        });

        expect(result.selectedPosts.map((post) => post.postNumber)).toEqual([1, 3]);
        expect(result.markdown.indexOf('## #1')).toBeLessThan(result.markdown.indexOf('## #3'));
        expect(result.markdown).toContain('Reply to #2 @alice');
        expect(result.markdown).toContain('👍5');
        expect(result.units[2]).toEqual(
            expect.objectContaining({ postNumber: 3, likeCount: 5, importanceScore: 35 })
        );
    });
});
