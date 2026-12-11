import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleFileUploads } from './web.js';
import { uploadFile } from '../upload.js';

vi.mock('../upload.js', () => ({
    uploadFile: vi.fn(async (file) => `/contrib_service/ttl_1d/${file.name}`),
}));

describe('Gemini Web attachment upload', () => {
    afterEach(() => vi.clearAllMocks());

    it('keeps image uploads supported and rejects non-image files before uploading any file', async () => {
        const files = [
            { base64: 'data:image/png;base64,AA==', type: 'image/png', name: 'figure.png' },
            { base64: 'data:application/pdf;base64,AA==', type: 'application/pdf', name: 'paper.pdf' },
        ];

        await expect(
            handleFileUploads(files, undefined, {
                uploadPushId: 'push-id',
                uploadClientPctx: 'client-pctx',
            })
        ).rejects.toThrow(/Remove non-image files \(paper.pdf\)/);

        expect(uploadFile).not.toHaveBeenCalled();
    });

    it('uploads image references sequentially using the existing image payload format', async () => {
        const files = [
            { base64: 'data:image/png;base64,AA==', type: 'image/png', name: 'one.png' },
            { base64: 'data:image/jpeg;base64,AA==', type: 'image/jpeg', name: 'two.jpg' },
        ];
        const order = [];
        uploadFile.mockImplementation(async (file) => {
            order.push('start:' + file.name);
            await Promise.resolve();
            order.push('end:' + file.name);
            return '/contrib_service/ttl_1d/' + file.name;
        });

        await expect(
            handleFileUploads(files, undefined, {
                uploadPushId: 'push-id',
                uploadClientPctx: 'client-pctx',
            })
        ).resolves.toEqual([
            [['/contrib_service/ttl_1d/one.png'], 'one.png'],
            [['/contrib_service/ttl_1d/two.jpg'], 'two.jpg'],
        ]);

        expect(order).toEqual([
            'start:one.png',
            'end:one.png',
            'start:two.jpg',
            'end:two.jpg',
        ]);
    });
});
