import { describe, expect, it } from 'vitest';
import { prepareWebRequest } from './web_request.js';

describe('Web request Skill references', () => {
    it('passes installed Skill names as native request options without rewriting prompt text', () => {
        const request = {
            text: 'Please use @prep-for-meetings and @generate-fresh-ideas',
            skillNames: ['prep-for-meetings', 'generate-fresh-ideas'],
        };
        const result = prepareWebRequest(request, {}, []);
        expect(result.fullText).toBe(request.text);
        expect(result.webOptions.skillNames).toEqual(request.skillNames);
    });
});
