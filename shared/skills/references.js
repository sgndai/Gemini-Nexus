function getCodeRanges(text) {
    const ranges = [];
    const pattern = /```[\s\S]*?```|`[^`\n]*`/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
}

function isInsideRanges(position, ranges) {
    return ranges.some(([start, end]) => position >= start && position < end);
}

export function getEnabledWebSkills(skills, skillsState = 'ready') {
    if (skillsState !== 'ready' || !Array.isArray(skills)) return [];
    const seen = new Set();
    return skills.filter((skill) => {
        if (!skill || skill.enabled !== true || typeof skill.name !== 'string') return false;
        if (!/^[a-z0-9][a-z0-9._-]*$/i.test(skill.name)) return false;
        const key = skill.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function extractSkillReferences(text, skills, skillsState = 'unavailable') {
    const source = typeof text === 'string' ? text : '';
    if (!source) return [];
    const byName = new Map();
    for (const skill of Array.isArray(skills) ? skills : []) {
        if (!skill || typeof skill.name !== 'string') continue;
        const key = skill.name.toLowerCase();
        const matches = byName.get(key) || [];
        matches.push(skill);
        byName.set(key, matches);
    }

    const codeRanges = getCodeRanges(source);
    const references = [];
    const pattern = /(^|[\s([{])@([a-z0-9][a-z0-9._-]*)/gi;
    let match;
    while ((match = pattern.exec(source)) !== null) {
        const start = match.index + match[1].length;
        if (isInsideRanges(start, codeRanges)) continue;
        const name = match[2];
        const candidates = byName.get(name.toLowerCase()) || [];
        let state = 'unknown';
        let skillId = null;
        if (candidates.length > 1) {
            state = 'ambiguous';
        } else if (candidates.length === 1) {
            skillId = candidates[0].id || null;
            if (candidates[0].enabled !== true) {
                state = 'disabled';
            } else if (skillsState !== 'ready') {
                state = skillsState === 'stale' ? 'stale' : 'unavailable';
            } else {
                state = 'candidate';
            }
        } else if (skillsState === 'stale') {
            state = 'stale';
        } else if (skillsState !== 'ready') {
            state = 'unavailable';
        }

        references.push({
            name,
            skillId,
            start,
            end: start + name.length + 1,
            state,
        });
    }
    return references;
}

export function createSkillPlan(text, skills, skillsState = 'unavailable') {
    const references = extractSkillReferences(text, skills, skillsState);
    return {
        state: references.length === 0 ? 'none' : 'plain-text-only',
        references,
        requestEncoding: 'plain-text',
        nativeInvocationVerified: false,
    };
}
