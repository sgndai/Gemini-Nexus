import { getConnectionSettings } from '../../managers/session/settings_store.js';

function isTrustedExtensionPage(sender) {
    return (
        sender?.id === chrome.runtime.id &&
        typeof sender.url === 'string' &&
        sender.url.startsWith(chrome.runtime.getURL(''))
    );
}

export class WebCapabilitiesHandler {
    constructor(webCapabilityManager) {
        this.webCapabilityManager = webCapabilityManager;
    }

    handle(request, sender, sendResponse) {
        if (!isTrustedExtensionPage(sender)) {
            sendResponse({
                action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                ok: false,
                error: 'This action is available only from Gemini Nexus.',
            });
            return false;
        }

        this.refresh()
            .then((result) => {
                sendResponse({ action: 'WEB_CAPABILITIES_REFRESH_RESULT', ok: true, ...result });
            })
            .catch((error) => {
                sendResponse({
                    action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                    ok: false,
                    error: error?.message || String(error),
                });
            });
        return true;
    }

    async refresh() {
        const settings = await getConnectionSettings({ provider: 'web' });
        const accountIndex = String(settings.webAccountIndex || '0');
        const snapshot = await this.webCapabilityManager.refresh(accountIndex);
        return {
            accountIndex,
            models: snapshot.webModels,
            skills: snapshot.webSkills,
            modelsState: snapshot.webModelsState,
            skillsState: snapshot.webSkillsState,
            modelsUpdatedAt: snapshot.webModelsUpdatedAt,
            skillsUpdatedAt: snapshot.webSkillsUpdatedAt,
            modelCount: snapshot.webModels.length,
            verifiedModelCount: snapshot.webModels.filter(
                (model) => model.routeState === 'verified'
            ).length,
            skillCount: snapshot.webSkills.length,
            skillsWarning: snapshot.skillsWarning || null,
        };
    }
}
