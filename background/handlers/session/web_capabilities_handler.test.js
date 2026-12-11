import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebCapabilitiesHandler } from './web_capabilities_handler.js';
import { getConnectionSettings } from '../../managers/session/settings_store.js';

vi.mock('../../managers/session/settings_store.js', () => ({
    getConnectionSettings: vi.fn(),
}));

describe('WebCapabilitiesHandler', () => {
    let manager;
    let handler;

    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.chrome = {
            runtime: {
                id: 'test-extension',
                getURL: (path) => 'chrome-extension://test-extension/' + path,
            },
        };
        getConnectionSettings.mockResolvedValue({ provider: 'web', webAccountIndex: '2' });
        manager = {
            refresh: vi.fn(async (accountIndex) => ({
                accountIndex,
                webModels: [
                    { value: '0123456789abcdef', label: '4 Carbon', routeState: 'unverified' },
                ],
                webSkills: [{ id: 'skill-1', name: 'draft-outline', enabled: true }],
                webModelsState: 'ready',
                webSkillsState: 'ready',
                webModelsUpdatedAt: 100,
                webSkillsUpdatedAt: 100,
                skillsWarning: null,
            })),
        };
        handler = new WebCapabilitiesHandler(manager);
    });

    it('rejects requests from ordinary web pages', () => {
        const sendResponse = vi.fn();
        expect(
            handler.handle(
                { action: 'REFRESH_WEB_CAPABILITIES' },
                { id: 'test-extension', url: 'https://example.com/' },
                sendResponse
            )
        ).toBe(false);
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({ ok: false, action: 'WEB_CAPABILITIES_REFRESH_RESULT' })
        );
        expect(manager.refresh).not.toHaveBeenCalled();
    });

    it('refreshes the selected account and returns route-verification state', async () => {
        const sendResponse = vi.fn();
        expect(
            handler.handle(
                { action: 'REFRESH_WEB_CAPABILITIES' },
                {
                    id: 'test-extension',
                    url: 'chrome-extension://test-extension/sandbox/index.html',
                },
                sendResponse
            )
        ).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(manager.refresh).toHaveBeenCalledWith('2');
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                ok: true,
                accountIndex: '2',
                modelCount: 1,
                verifiedModelCount: 0,
                skillCount: 1,
                modelsState: 'ready',
                skillsState: 'ready',
            })
        );
    });

    it('returns a useful error when capability refresh fails', async () => {
        manager.refresh.mockRejectedValueOnce(new Error('Google account session expired'));
        const sendResponse = vi.fn();
        handler.handle(
            { action: 'REFRESH_WEB_CAPABILITIES' },
            {
                id: 'test-extension',
                url: 'chrome-extension://test-extension/sandbox/index.html',
            },
            sendResponse
        );
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                ok: false,
                error: 'Google account session expired',
            })
        );
    });
});
