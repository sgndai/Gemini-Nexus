import { describe, expect, it, vi } from 'vitest';
import {
    listWebCapabilities,
    parseWebModelDirectory,
    parseWebSkillsDirectory,
    WEB_MODEL_DIRECTORY_RPC,
    WEB_SKILLS_DIRECTORY_RPC,
} from './web_capabilities.js';
import * as webRpc from './shared/web_rpc.js';

describe('Gemini Web capability directory parsing', () => {
    it('discovers account-visible model labels without claiming their request routes are verified', () => {
        const models = parseWebModelDirectory({
            15: [
                ['0123456789abcdef', 'everyday help', 'Daily model', null, null, null, null, null, null, null, null, '4 Hydrogen', 'Fast help'],
                ['1123456789abcdef', 'deeper analysis', 'Analysis', null, null, null, null, null, null, null, null, '4 Neon', 'Reasoning'],
                ['2123456789abcdef', 'code and complex work', 'Coding', null, null, null, null, null, null, null, null, '4 Carbon', 'Top tier'],
            ],
        });

        expect(models).toMatchObject([
            { value: '0123456789abcdef', label: '4 Hydrogen', routeState: 'unverified', route: null },
            { value: '1123456789abcdef', label: '4 Neon', routeState: 'unverified', route: null },
            { value: '2123456789abcdef', label: '4 Carbon', routeState: 'unverified', route: null },
        ]);
        expect(models.every((model) => model.allowedThinkingLevels.length === 0)).toBe(true);
    });

    it('reads only Skill metadata and keeps enabled state', () => {
        expect(
            parseWebSkillsDirectory({
                0: [
                    ['skill-id-1', 'generate-fresh-ideas', 'Generate fresh ideas', 'PRIVATE PROMPT', true, null, null, null, null, null, null, null, null, 'v2'],
                    ['skill-id-2', 'disabled-skill', 'Disabled', '', false],
                ],
            })
        ).toEqual([
            {
                id: 'skill-id-1',
                name: 'generate-fresh-ideas',
                description: 'Generate fresh ideas',
                enabled: true,
                versionId: 'v2',
            },
            {
                id: 'skill-id-2',
                name: 'disabled-skill',
                description: 'Disabled',
                enabled: false,
            },
        ]);
    });

    it('returns model and Skill directories from one batch request', async () => {
        const spy = vi.spyOn(webRpc, 'executeWebRpc').mockResolvedValue([
            {
                rpcid: WEB_MODEL_DIRECTORY_RPC,
                body: { 15: [['0123456789abcdef', 'everyday help', '', null, null, null, null, null, null, null, null, '4 Hydrogen']] },
            },
            {
                rpcid: WEB_SKILLS_DIRECTORY_RPC,
                body: { 0: [['skill-id', 'my-skill', 'description', '', true]] },
            },
        ]);
        const result = await listWebCapabilities({ atValue: 'at', blValue: 'bl' });
        expect(spy).toHaveBeenCalledWith(
            { atValue: 'at', blValue: 'bl' },
            [
                { rpcid: WEB_MODEL_DIRECTORY_RPC, payload: '[]', identifier: 'models' },
                { rpcid: WEB_SKILLS_DIRECTORY_RPC, payload: '[]', identifier: 'skills' },
            ],
            {}
        );
        expect(result.models[0].label).toBe('4 Hydrogen');
        expect(result.skills[0].name).toBe('my-skill');
    });
});
