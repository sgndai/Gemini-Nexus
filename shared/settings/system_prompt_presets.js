import { createPrefixedId } from '../utils/index.js';

export const SYSTEM_PROMPT_PRESETS_STORAGE_KEY = 'geminiSystemPromptPresets';
const MAX_PRESETS = 50;
const MAX_NAME_LENGTH = 80;
const MAX_CONTENT_LENGTH = 30000;

export function normalizeSystemPromptPresets(value) {
    if (!Array.isArray(value)) return [];

    const seen = new Set();
    return value
        .map((entry) => {
            const id = String(entry?.id || '').trim();
            const name = String(entry?.name || '')
                .trim()
                .slice(0, MAX_NAME_LENGTH);
            const content = String(entry?.content || '')
                .trim()
                .slice(0, MAX_CONTENT_LENGTH);
            if (!id || !name || !content || seen.has(id)) return null;
            seen.add(id);
            return {
                id,
                name,
                content,
                createdAt: Number(entry?.createdAt) || Date.now(),
                updatedAt: Number(entry?.updatedAt) || Date.now(),
            };
        })
        .filter(Boolean)
        .slice(0, MAX_PRESETS);
}

export function createSystemPromptPreset(name, content) {
    const now = Date.now();
    return {
        id: createPrefixedId('system_prompt'),
        name: String(name || '')
            .trim()
            .slice(0, MAX_NAME_LENGTH),
        content: String(content || '')
            .trim()
            .slice(0, MAX_CONTENT_LENGTH),
        createdAt: now,
        updatedAt: now,
    };
}

export function getSystemPromptPresetById(presets, id) {
    if (!id) return null;
    return normalizeSystemPromptPresets(presets).find((preset) => preset.id === id) || null;
}
