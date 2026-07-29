import { describe, expect, it } from 'vitest';
import {
    appendStoredTextAttachments,
    getAttachmentCapabilities,
    prepareAttachmentsForRequest,
    TEXT_ATTACHMENT_MAX_CHARS,
} from './capabilities.js';

function toDataUrl(text, mime = 'text/plain') {
    return `data:${mime};base64,${btoa(unescape(encodeURIComponent(text)))}`;
}

describe('attachment capabilities', () => {
    it('keeps Gemini Official images and documents native', async () => {
        const files = [
            { base64: 'data:image/png;base64,AAAA', type: 'image/png', name: 'a.png' },
            {
                base64: 'data:application/pdf;base64,BBBB',
                type: 'application/pdf',
                name: 'a.pdf',
            },
        ];

        const result = await prepareAttachmentsForRequest(
            files,
            'official',
            'gemini-3.1-pro-preview'
        );

        expect(result.capabilities).toMatchObject({
            imageInput: true,
            nativeDocuments: true,
            localTextFiles: true,
        });
        expect(result.requestFiles).toHaveLength(2);
        expect(result.textBlocks).toEqual([]);
    });

    it('drops images for text-only models while converting text files', async () => {
        const files = [
            { base64: 'data:image/png;base64,AAAA', type: 'image/png', name: 'a.png' },
            {
                base64: toDataUrl('# Notes', 'text/markdown'),
                type: 'text/markdown',
                name: 'notes.md',
            },
        ];

        const result = await prepareAttachmentsForRequest(files, 'deepseek', 'deepseek-chat');

        expect(result.capabilities.imageInput).toBe(false);
        expect(result.requestFiles).toEqual([]);
        expect(result.feedback.ignoredImages).toEqual(['a.png']);
        expect(result.feedback.injectedTextFiles).toEqual(['notes.md']);
        expect(result.textBlocks[0]).toContain('[Attached text file: notes.md]');
        expect(result.textBlocks[0]).toContain('# Notes');
        expect(result.historyAttachments[0]).toMatchObject({
            name: 'notes.md',
            delivery: 'text',
            textContent: '# Notes',
        });
    });

    it('skips PDFs outside Gemini Official', async () => {
        const result = await prepareAttachmentsForRequest(
            [
                {
                    base64: 'data:application/pdf;base64,BBBB',
                    type: 'application/pdf',
                    name: 'spec.pdf',
                },
            ],
            'openai',
            'openai_custom'
        );

        expect(result.requestFiles).toEqual([]);
        expect(result.feedback.skippedPdfs).toEqual(['spec.pdf']);
    });

    it('skips a text file over the per-file limit', async () => {
        const content = 'x'.repeat(TEXT_ATTACHMENT_MAX_CHARS + 1);
        const result = await prepareAttachmentsForRequest(
            [
                {
                    base64: toDataUrl(content),
                    type: 'text/plain',
                    name: 'large.txt',
                },
            ],
            'deepseek',
            'deepseek-chat'
        );

        expect(result.textBlocks).toEqual([]);
        expect(result.feedback.skippedTooLarge).toEqual(['large.txt']);
    });

    it('replays converted text files from stored attachment metadata', () => {
        const text = appendStoredTextAttachments('Review this', [
            {
                base64: toDataUrl('const x = 1;', 'text/javascript'),
                type: 'text/javascript',
                name: 'sample.js',
                delivery: 'text',
                textContent: 'const x = 1;',
            },
        ]);

        expect(text).toContain('Review this');
        expect(text).toContain('[Attached text file: sample.js]');
        expect(text).toContain('const x = 1;');
    });

    it('uses model-level image detection for compatible APIs', () => {
        expect(getAttachmentCapabilities('openai', 'openai_custom').imageInput).toBe(false);
        expect(getAttachmentCapabilities('openrouter', 'google/gemini-2.5-pro').imageInput).toBe(
            true
        );
        expect(getAttachmentCapabilities('dashscope', 'qwen-vl-max').imageInput).toBe(true);
        expect(getAttachmentCapabilities('zhipu', 'glm-4-plus').imageInput).toBe(false);
    });
});
