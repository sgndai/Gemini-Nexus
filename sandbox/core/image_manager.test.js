// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageManager } from './image_manager.js';

vi.mock('./i18n.js', () => ({
    t: (key) => key,
}));

describe('ImageManager file intake', () => {
    let input;
    let imageInput;
    let imagePreview;
    let inputWrapper;
    let onError;
    let manager;
    let readerInstances;

    beforeEach(() => {
        document.body.innerHTML =
            '<input id="image-input" type="file"><div id="image-preview"></div><div class="input-wrapper"></div><textarea id="prompt"></textarea>';
        input = document.getElementById('prompt');
        imageInput = document.getElementById('image-input');
        imagePreview = document.getElementById('image-preview');
        inputWrapper = document.querySelector('.input-wrapper');
        onError = vi.fn();
        readerInstances = [];

        class MockFileReader {
            readAsDataURL(file) {
                this.file = file;
                readerInstances.push(this);
            }
        }
        vi.stubGlobal('FileReader', MockFileReader);

        manager = new ImageManager(
            { imageInput, imagePreview, inputWrapper, inputFn: input },
            { onError }
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('rejects files above 20 MB before starting FileReader', () => {
        manager.handleFile({
            name: 'large.png',
            type: 'image/png',
            size: 20 * 1024 * 1024 + 1,
        });

        expect(readerInstances).toHaveLength(0);
        expect(onError).toHaveBeenCalledWith('attachmentTooLarge');
        expect(manager.getFiles()).toHaveLength(0);
    });

    it('limits selected plus pending files to ten', () => {
        for (let index = 0; index < 10; index += 1) {
            manager.files.push({
                name: `image-${index}.png`,
                type: 'image/png',
                base64: 'data:image/png;base64,AA==',
            });
        }

        manager.handleFile({ name: 'eleventh.png', type: 'image/png', size: 10 });
        expect(readerInstances).toHaveLength(0);
        expect(onError).toHaveBeenCalledWith('attachmentCountExceeded');
    });

    it('tracks pending reads and adds the file only after a successful read', () => {
        manager.handleFile({ name: 'small.png', type: 'image/png', size: 10 });
        expect(manager.hasPendingFileReads()).toBe(true);
        expect(manager.getFiles()).toHaveLength(0);

        readerInstances[0].onload({
            target: { result: 'data:image/png;base64,AA==' },
        });

        expect(manager.hasPendingFileReads()).toBe(false);
        expect(manager.getFiles()).toHaveLength(1);
        expect(manager.getFiles()[0].name).toBe('small.png');
    });

    it('clears the pending state and reports FileReader errors', () => {
        manager.handleFile({ name: 'broken.png', type: 'image/png', size: 10 });
        readerInstances[0].onerror();

        expect(manager.hasPendingFileReads()).toBe(false);
        expect(manager.getFiles()).toHaveLength(0);
        expect(onError).toHaveBeenCalledWith('attachmentReadFailed');
    });
});
