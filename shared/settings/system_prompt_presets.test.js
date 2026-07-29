import { describe, expect, it } from 'vitest';
import { createSystemPromptPreset, normalizeSystemPromptPresets } from './system_prompt_presets.js';

describe('system prompt presets', () => {
    it('keeps only complete presets with unique ids', () => {
        expect(
            normalizeSystemPromptPresets([
                { id: 'a', name: 'Summary', content: 'Summarize the input.' },
                { id: 'a', name: 'Duplicate', content: 'Ignore me.' },
                { id: 'b', name: '', content: 'Missing name.' },
            ])
        ).toEqual([
            expect.objectContaining({
                id: 'a',
                name: 'Summary',
                content: 'Summarize the input.',
            }),
        ]);
    });

    it('creates a named preset with a stable id', () => {
        const preset = createSystemPromptPreset('Research', 'Check the evidence.');
        expect(preset.id).toMatch(/^system_prompt_/);
        expect(preset.name).toBe('Research');
        expect(preset.content).toBe('Check the evidence.');
    });
});
