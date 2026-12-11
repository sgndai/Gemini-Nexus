import { executeWebRpc } from './shared/web_rpc.js';

export const WEB_MODEL_DIRECTORY_RPC = 'otAQ7b';
export const WEB_SKILLS_DIRECTORY_RPC = 'cCSu7';

export function parseWebModelDirectory(body) {
    const rawModels = Array.isArray(body?.[15]) ? body[15] : [];
    const seen = new Set();
    return rawModels
        .filter(
            (raw) =>
                Array.isArray(raw) &&
                typeof raw[0] === 'string' &&
                /^[0-9a-f]{16}$/i.test(raw[0].trim())
        )
        .map((raw) => {
            const value = raw[0].trim();
            const displayName = typeof raw[1] === 'string' ? raw[1].trim() : '';
            const description = typeof raw[2] === 'string' ? raw[2].trim() : '';
            const versionedName = typeof raw[11] === 'string' ? raw[11].trim() : '';
            const key = value.toLowerCase();
            if (seen.has(key)) return null;
            seen.add(key);
            return {
                value,
                label: versionedName || displayName || value,
                ...(displayName ? { displayName } : {}),
                ...(description ? { description } : {}),
                available: true,
                routeState: 'unverified',
                route: null,
                allowedThinkingLevels: [],
            };
        })
        .filter(Boolean);
}

export function parseWebSkillsDirectory(body) {
    const rawSkills = Array.isArray(body?.[0]) ? body[0] : [];
    const seen = new Set();
    const skills = [];
    for (const raw of rawSkills) {
        if (!Array.isArray(raw) || typeof raw[0] !== 'string' || !raw[0].trim()) continue;
        const id = raw[0].trim();
        if (seen.has(id)) continue;
        seen.add(id);
        const name = typeof raw[1] === 'string' && raw[1].trim() ? raw[1].trim() : id;
        const description = typeof raw[2] === 'string' ? raw[2].trim() : '';
        const versionId =
            typeof raw[13] === 'string' && raw[13].trim() ? raw[13].trim() : null;
        const skill = { id, name };
        if (description) skill.description = description;
        if (typeof raw[4] === 'boolean') skill.enabled = raw[4];
        if (versionId) skill.versionId = versionId;
        skills.push(skill);
    }
    return skills;
}

export async function listWebCapabilities(context, options = {}) {
    const parts = await executeWebRpc(
        context,
        [
            { rpcid: WEB_MODEL_DIRECTORY_RPC, payload: '[]', identifier: 'models' },
            { rpcid: WEB_SKILLS_DIRECTORY_RPC, payload: '[]', identifier: 'skills' },
        ],
        options
    );
    const modelPart = parts.find((part) => part.rpcid === WEB_MODEL_DIRECTORY_RPC);
    if (!modelPart || modelPart.error) {
        throw new Error(
            modelPart?.error
                ? `Gemini Web model directory failed: ${modelPart.error}`
                : 'Gemini Web did not return its model directory.'
        );
    }
    const skillsPart = parts.find((part) => part.rpcid === WEB_SKILLS_DIRECTORY_RPC);
    const models = parseWebModelDirectory(modelPart.body);
    if (models.length === 0) {
        throw new Error('Gemini Web returned no model entries for this account.');
    }
    return {
        models,
        skills: skillsPart && !skillsPart.error ? parseWebSkillsDirectory(skillsPart.body) : null,
        skillsError: skillsPart?.error || null,
    };
}
