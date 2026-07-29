// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestPreviewController } from './request_preview.js';
import { copyToClipboard } from '../render/clipboard.js';

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

vi.mock('../render/clipboard.js', () => ({
    copyToClipboard: vi.fn(async () => {}),
}));

vi.mock('./templates/icons.js', () => ({
    TemplateIcons: { CLOSE: '<svg></svg>' },
}));

function previewResult() {
    return {
        action: 'PROMPT_PREVIEW_RESULT',
        requestId: 'preview-1',
        status: 'success',
        preview: {
            provider: 'openai',
            model: 'gpt-5',
            counts: {
                textCharacters: 120,
                estimatedTokens: 30,
                historyMessages: 2,
                attachments: 1,
                pageContextCharacters: 80,
            },
            warnings: ['compression-pending'],
            readableText: 'READABLE REQUEST',
            rawJson: '{"raw":true}',
        },
        preparedPromptSnapshot: { version: 1, systemInstruction: 'Frozen source' },
    };
}

describe('RequestPreviewController', () => {
    beforeEach(() => {
        document.body.innerHTML = '<textarea id="prompt"></textarea>';
        vi.clearAllMocks();
    });

    it('renders readable and raw views and sends the reviewed snapshot', async () => {
        const onSend = vi.fn(async () => {});
        const controller = new RequestPreviewController();
        controller.setCallbacks({
            onRequest: vi.fn(async () => ({
                requestId: 'preview-1',
                fingerprint: 'same',
                feedbackMessage: 'attachment feedback',
            })),
            onSend,
            getFingerprint: () => 'same',
        });

        await controller.open();
        controller.handleResult(previewResult());

        expect(document.querySelector('.request-preview-content').textContent).toBe(
            'READABLE REQUEST'
        );
        expect(document.querySelector('.request-preview-feedback').textContent).toContain(
            'attachment feedback'
        );
        expect(document.querySelector('.request-preview-feedback').textContent).toContain(
            'requestPreviewCompressionPending'
        );

        document.querySelector('[data-preview-tab="raw"]').click();
        expect(document.querySelector('.request-preview-content').textContent).toBe('{"raw":true}');
        document.querySelector('.request-preview-copy').click();
        await vi.waitFor(() => expect(copyToClipboard).toHaveBeenCalledWith('{"raw":true}'));

        document.querySelector('.request-preview-send').click();
        await vi.waitFor(() =>
            expect(onSend).toHaveBeenCalledWith({
                preparedPromptSnapshot: expect.objectContaining({
                    systemInstruction: 'Frozen source',
                }),
            })
        );
    });

    it('marks an open preview stale after the draft changes and blocks send', async () => {
        const onSend = vi.fn();
        let fingerprint = 'before';
        const controller = new RequestPreviewController();
        controller.setCallbacks({
            onRequest: vi.fn(async () => ({ requestId: 'preview-1', fingerprint })),
            onSend,
            getFingerprint: () => fingerprint,
        });

        await controller.open();
        controller.handleResult(previewResult());
        fingerprint = 'after';
        document.getElementById('prompt').dispatchEvent(new Event('input', { bubbles: true }));

        expect(document.querySelector('.request-preview-stale').hidden).toBe(false);
        expect(document.querySelector('.request-preview-send').disabled).toBe(true);
        await controller.sendCurrent();
        expect(onSend).not.toHaveBeenCalled();
    });
});
