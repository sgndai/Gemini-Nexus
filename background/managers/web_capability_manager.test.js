import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebCapabilityManager, WEB_CAPABILITY_CACHE_TTL_MS } from './web_capability_manager.js';

describe('WebCapabilityManager', () => {
    let auth;
    let stored;
    let listCapabilities;
    let now;

    beforeEach(() => {
        now = 1000000;
        stored = {};
        globalThis.chrome = {
            storage: {
                local: {
                    get: vi.fn(async () => stored),
                    set: vi.fn(async (update) => {
                        stored = { ...stored, ...update };
                    }),
                },
            },
        };
        auth = {
            ensureInitialized: vi.fn(async () => {}),
            getOrFetchContext: vi.fn(async (index) => ({
                atValue: 'at-' + index,
                blValue: 'bl-' + index,
                authUser: index,
            })),
            clearContext: vi.fn(async () => {}),
        };
        listCapabilities = vi.fn(async () => ({
            models: [{ value: '0123456789abcdef', label: '4 Carbon', routeState: 'unverified' }],
            skills: [{ id: 'skill-1', name: 'draft-outline', enabled: true }],
            skillsError: null,
        }));
    });

    it('keeps model and Skills caches independent for each account', async () => {
        const manager = new WebCapabilityManager(auth, { listCapabilities, now: () => now });
        await manager.refresh('1');
        const snapshot = await manager.getSnapshot('1');
        const other = await manager.getSnapshot('0');
        expect(snapshot.webModelsState).toBe('ready');
        expect(snapshot.webSkillsState).toBe('ready');
        expect(snapshot.webModels[0].routeState).toBe('unverified');
        expect(other.webModelsState).toBe('unavailable');
        expect(other.webSkillsState).toBe('unavailable');
    });

    it('marks cached directories stale after the ten-minute TTL', async () => {
        const manager = new WebCapabilityManager(auth, { listCapabilities, now: () => now });
        await manager.refresh('0');
        now += WEB_CAPABILITY_CACHE_TTL_MS + 1;
        const snapshot = await manager.getSnapshot('0');
        expect(snapshot.webModelsState).toBe('stale');
        expect(snapshot.webSkillsState).toBe('stale');
    });

    it('preserves the previous Skills cache and timestamp when the Skills RPC fails', async () => {
        const manager = new WebCapabilityManager(auth, { listCapabilities, now: () => now });
        await manager.refresh('0');
        const originalTimestamp = stored.geminiWebSkillsUpdatedAtByAccount['0'];
        now += 1000;
        listCapabilities.mockResolvedValueOnce({
            models: [{ value: '1123456789abcdef', label: '4 Hydrogen', routeState: 'unverified' }],
            skills: null,
            skillsError: 'temporary skills RPC error',
        });
        const snapshot = await manager.refresh('0');
        expect(snapshot.webSkills[0].id).toBe('skill-1');
        expect(snapshot.webSkillsUpdatedAt).toBe(originalTimestamp);
        expect(snapshot.webSkillsState).toBe('ready');
        expect(snapshot.skillsWarning).toBe('temporary skills RPC error');
    });

    it('deduplicates simultaneous refreshes for the same account', async () => {
        let resolveList;
        listCapabilities.mockImplementation(() => new Promise((resolve) => {
            resolveList = resolve;
        }));
        const manager = new WebCapabilityManager(auth, { listCapabilities, now: () => now });
        const first = manager.refresh('0');
        const second = manager.refresh('0');
        await vi.waitFor(() => expect(listCapabilities).toHaveBeenCalledTimes(1));
        resolveList({
            models: [{ value: '0123456789abcdef', label: '4 Carbon', routeState: 'unverified' }],
            skills: [],
            skillsError: null,
        });
        await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    });
});
