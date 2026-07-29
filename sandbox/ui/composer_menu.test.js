import { describe, expect, it } from 'vitest';
import { calculateComposerMenuPosition } from './composer_menu.js';

describe('composer menu positioning', () => {
    it('opens nested menus to the right when there is room', () => {
        const result = calculateComposerMenuPosition({
            triggerRect: { top: 80, bottom: 112, left: 100, right: 260 },
            menuWidth: 180,
            menuHeight: 220,
            viewportWidth: 720,
            viewportHeight: 640,
            nested: true,
        });
        expect(result.horizontal).toBe('right');
        expect(result.left).toBe(266);
    });

    it('flips nested menus to the left near the right edge', () => {
        const result = calculateComposerMenuPosition({
            triggerRect: { top: 420, bottom: 452, left: 520, right: 680 },
            menuWidth: 200,
            menuHeight: 260,
            viewportWidth: 700,
            viewportHeight: 600,
            nested: true,
        });
        expect(result.horizontal).toBe('left');
        expect(result.left).toBe(314);
        expect(result.top).toBe(332);
    });

    it('opens primary menus below when there is not enough room above', () => {
        const result = calculateComposerMenuPosition({
            triggerRect: { top: 20, bottom: 52, left: 16, right: 116 },
            menuWidth: 220,
            menuHeight: 180,
            viewportWidth: 360,
            viewportHeight: 480,
        });
        expect(result.vertical).toBe('below');
        expect(result.top).toBe(58);
    });
});
