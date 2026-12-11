import { describe, expect, it } from 'vitest';
import {
    createSkillPlan,
    extractSkillReferences,
    getEnabledWebSkills,
} from './references.js';

const skills = [
    { id: '1', name: 'draft-outline', enabled: true },
    { id: '2', name: 'generate-fresh-ideas', enabled: true },
    { id: '3', name: 'disabled-skill', enabled: false },
];

describe('Gemini Web Skill references', () => {
    it('suggests only enabled Skills from a fresh directory', () => {
        expect(getEnabledWebSkills(skills, 'ready').map((skill) => skill.name)).toEqual([
            'draft-outline',
            'generate-fresh-ideas',
        ]);
        expect(getEnabledWebSkills(skills, 'stale')).toEqual([]);
    });

    it('recognizes exact @Skill references while excluding emails and code', () => {
        const text =
            'Use @draft-outline and @generate-fresh-ideas. Email user@example.com. Code: `@draft-outline`\n```\n@generate-fresh-ideas\n```';
        expect(extractSkillReferences(text, skills, 'ready')).toMatchObject([
            { name: 'draft-outline', skillId: '1', state: 'candidate' },
            { name: 'generate-fresh-ideas', skillId: '2', state: 'candidate' },
        ]);
    });

    it('marks stale, disabled and unknown references without claiming invocation', () => {
        expect(extractSkillReferences('@draft-outline @disabled-skill @missing', skills, 'stale'))
            .toMatchObject([
                { name: 'draft-outline', state: 'stale' },
                { name: 'disabled-skill', state: 'disabled' },
                { name: 'missing', state: 'stale' },
            ]);
        expect(createSkillPlan('@draft-outline', skills, 'ready')).toMatchObject({
            state: 'plain-text-only',
            requestEncoding: 'plain-text',
            nativeInvocationVerified: false,
        });
    });
});
