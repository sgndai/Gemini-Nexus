// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillMentionPicker } from './skill_mention_picker.js';

vi.mock('../core/i18n.js', () => ({ t: (key) => key }));

describe('SkillMentionPicker', () => {
    let input;
    let menu;
    let picker;
    const skills = [
        { id: '1', name: 'draft-outline', description: 'Draft an outline', enabled: true },
        { id: '2', name: 'generate-fresh-ideas', description: 'Generate ideas', enabled: true },
        { id: '3', name: 'disabled-skill', enabled: false },
    ];

    beforeEach(() => {
        document.body.innerHTML =
            '<textarea id="prompt"></textarea><div id="skill-mention-menu" class="tools-menu" hidden></div>';
        input = document.getElementById('prompt');
        menu = document.getElementById('skill-mention-menu');
        picker = new SkillMentionPicker(input, menu, () => skills, () => 'ready');
    });

    afterEach(() => {
        picker.close();
        vi.restoreAllMocks();
    });

    it('shows only enabled Skills matching the token after @', () => {
        input.value = 'Please use @draft';
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(menu.hidden).toBe(false);
        expect(menu.textContent).toContain('draft-outline');
        expect(menu.textContent).not.toContain('disabled-skill');
    });

    it('inserts a plain-text @Skill reference at the caret', () => {
        input.value = 'Please use @draft';
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        menu.querySelector('[role="option"]').click();
        expect(input.value).toBe('Please use @draft-outline ');
        expect(menu.hidden).toBe(true);
    });

    it('does not offer cached Skills when the directory is stale', () => {
        picker.getSkillsState = () => 'stale';
        input.value = '@';
        input.setSelectionRange(1, 1);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(menu.textContent).toContain('skillMentionNotReady');
        expect(menu.querySelector('[role="option"]')).toBeNull();
    });
});
