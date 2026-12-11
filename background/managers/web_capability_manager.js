import { listWebCapabilities } from '../../services/providers/web_capabilities.js';
import { getWebCapabilityCache } from '../../shared/settings/connection.js';

export const WEB_CAPABILITY_CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeAccountIndex(value) {
    const index = String(value ?? '0').trim();
    return /^\d+$/.test(index) ? index : '0';
}

export class WebCapabilityManager {
    constructor(authManager, { listCapabilities = listWebCapabilities, now = () => Date.now() } = {}) {
        this.authManager = authManager;
        this.listCapabilities = listCapabilities;
        this.now = now;
        this.inFlightRefreshes = new Map();
        this.storageWriteQueue = Promise.resolve();
    }

    async getSnapshot(accountIndex) {
        const index = normalizeAccountIndex(accountIndex);
        const stored = await chrome.storage.local.get([
            'geminiWebModelCatalogByAccount',
            'geminiWebSkillsByAccount',
            'geminiWebCapabilitiesUpdatedAtByAccount',
            'geminiWebModelsUpdatedAtByAccount',
            'geminiWebSkillsUpdatedAtByAccount',
        ]);
        return { accountIndex: index, ...getWebCapabilityCache(stored, index, this.now()) };
    }

    async refresh(accountIndex) {
        const index = normalizeAccountIndex(accountIndex);
        const inFlight = this.inFlightRefreshes.get(index);
        if (inFlight) return inFlight;
        const task = this.performRefresh(index);
        this.inFlightRefreshes.set(index, task);
        try {
            return await task;
        } finally {
            if (this.inFlightRefreshes.get(index) === task) this.inFlightRefreshes.delete(index);
        }
    }

    async performRefresh(accountIndex) {
        await this.authManager.ensureInitialized();
        let capabilities;
        try {
            const context = await this.authManager.getOrFetchContext(accountIndex);
            capabilities = await this.listCapabilities(context);
        } catch (error) {
            const message = String(error?.message || error);
            if (message.includes('WEB_RPC_HTTP_400')) {
                await this.authManager.clearContext(accountIndex);
                const context = await this.authManager.getOrFetchContext(accountIndex);
                capabilities = await this.listCapabilities(context);
            } else {
                if (message.includes('NEEDS_LOGIN')) await this.authManager.clearContext(accountIndex);
                throw error;
            }
        }
        await this.persistSnapshot(accountIndex, capabilities);
        return { ...(await this.getSnapshot(accountIndex)), skillsWarning: capabilities.skillsError || null };
    }

    async persistSnapshot(accountIndex, capabilities) {
        const index = normalizeAccountIndex(accountIndex);
        const writeTask = this.storageWriteQueue.then(async () => {
            const existing = await chrome.storage.local.get([
                'geminiWebModelCatalogByAccount',
                'geminiWebSkillsByAccount',
                'geminiWebCapabilitiesUpdatedAtByAccount',
                'geminiWebModelsUpdatedAtByAccount',
                'geminiWebSkillsUpdatedAtByAccount',
            ]);
            const modelsByAccount = { ...(existing.geminiWebModelCatalogByAccount || {}) };
            const skillsByAccount = { ...(existing.geminiWebSkillsByAccount || {}) };
            const combinedUpdatedAt = { ...(existing.geminiWebCapabilitiesUpdatedAtByAccount || {}) };
            const modelsUpdatedAt = { ...(existing.geminiWebModelsUpdatedAtByAccount || {}) };
            const skillsUpdatedAt = { ...(existing.geminiWebSkillsUpdatedAtByAccount || {}) };
            const updatedAt = this.now();
            modelsByAccount[index] = capabilities.models;
            modelsUpdatedAt[index] = updatedAt;
            combinedUpdatedAt[index] = updatedAt;
            if (Array.isArray(capabilities.skills)) {
                skillsByAccount[index] = capabilities.skills;
                skillsUpdatedAt[index] = updatedAt;
            }
            await chrome.storage.local.set({
                geminiWebModelCatalogByAccount: modelsByAccount,
                geminiWebSkillsByAccount: skillsByAccount,
                geminiWebCapabilitiesUpdatedAtByAccount: combinedUpdatedAt,
                geminiWebModelsUpdatedAtByAccount: modelsUpdatedAt,
                geminiWebSkillsUpdatedAtByAccount: skillsUpdatedAt,
            });
        });
        this.storageWriteQueue = writeTask.catch(() => {});
        await writeTask;
    }
}
