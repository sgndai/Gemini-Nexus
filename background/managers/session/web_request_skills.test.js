import { describe, expect, it } from 'vitest';
import { prepareWebRequest } from './web_request.js';

describe('Web request capability plans', () => {
    it('keeps @Skill references in the prompt and reports plain-text-only handling', () => {
        const request = { text: 'Please use @draft-outline for this task.' };
        const settings = {
            webSkills: [{ id: 'skill-1', name: 'draft-outline', enabled: true }],
            webSkillsState: 'ready',
            webModels: [],
            webAccountIndex: '1',
        };
        const result = prepareWebRequest(request, settings, []);
        expect(result.fullText).toBe(request.text);
        expect(result.webOptions).not.toHaveProperty('skillNames');
        expect(result.skillPlan).toMatchObject({
            state: 'plain-text-only',
            requestEncoding: 'plain-text',
            nativeInvocationVerified: false,
            references: [{ name: 'draft-outline', skillId: 'skill-1', state: 'candidate' }],
        });
        expect(result.capabilityRevision.accountIndex).toBe('1');
    });

    it('reports discovered model candidates and unverified document uploads', () => {
        const result = prepareWebRequest(
            {
                text: 'Summarize this.',
                model: '0123456789abcdef',
                files: [{ name: 'notes.txt', type: 'text/plain', base64: 'data:text/plain;base64,SGk=' }],
            },
            {
                webModels: [
                    { value: '0123456789abcdef', label: '4 Carbon', routeState: 'unverified' },
                ],
                webAccountIndex: '2',
                webModelsUpdatedAt: 123,
            },
            []
        );
        expect(result.modelPlan).toMatchObject({
            label: '4 Carbon',
            routeState: 'unverified',
            route: null,
        });
        expect(result.attachmentPlan[0]).toMatchObject({
            name: 'notes.txt',
            state: 'unverified-document-upload',
            supported: false,
        });
        expect(result.capabilityRevision.accountIndex).toBe('2');
    });
});
