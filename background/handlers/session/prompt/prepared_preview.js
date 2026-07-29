const PREPARED_PREVIEW_VERSION = 1;
const PREPARED_PREVIEW_MAX_AGE_MS = 10 * 60 * 1000;

function describeFiles(files) {
    return (Array.isArray(files) ? files : []).map((file) => ({
        name: String(file?.name || ''),
        type: String(file?.type || ''),
        delivery: String(file?.delivery || ''),
        dataLength: typeof file?.base64 === 'string' ? file.base64.length : 0,
        textLength: typeof file?.textContent === 'string' ? file.textContent.length : 0,
    }));
}

function getRequestConfiguration(request = {}) {
    return {
        provider: String(request.provider || ''),
        model: String(request.model || ''),
        systemInstruction: String(request.systemInstruction || ''),
        includePageContext: request.includePageContext === true,
        pageContextSelection: request.pageContextSelection || null,
        contextMode: request.contextMode || null,
        contextRecentTurns: request.contextRecentTurns ?? null,
        enableBrowserControl: request.enableBrowserControl === true,
        liveArtifactsEnabled: request.liveArtifactsEnabled === true,
        enableMcpTools: request.enableMcpTools === true,
        mcpServers: Array.isArray(request.mcpServers) ? request.mcpServers : [],
        webThinkingLevel: request.webThinkingLevel || null,
        webTemporaryChat: request.webTemporaryChat === true,
    };
}

function stableJson(value) {
    return JSON.stringify(value);
}

function hashString(value) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index++) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function getConfigurationFingerprint(request) {
    return hashString(stableJson(getRequestConfiguration(request)));
}

export function createPreparedPromptSnapshot(request, buildResult) {
    return {
        version: PREPARED_PREVIEW_VERSION,
        createdAt: Date.now(),
        requestText: String(buildResult?.userPrompt ?? request?.text ?? ''),
        files: describeFiles(request?.files),
        configurationFingerprint: getConfigurationFingerprint(request),
        systemInstruction: String(buildResult?.systemInstruction || ''),
        systemSections: Array.isArray(buildResult?.systemSections)
            ? buildResult.systemSections
            : [],
        historyOverride: Array.isArray(request?.historyOverride) ? request.historyOverride : null,
    };
}

export function applyPreparedPromptSnapshot(request = {}) {
    const snapshot = request.preparedPromptSnapshot;
    if (!snapshot || typeof snapshot !== 'object') return null;

    if (snapshot.version !== PREPARED_PREVIEW_VERSION) {
        throw new Error('The request preview format changed. Refresh the preview before sending.');
    }
    const createdAt = Number(snapshot.createdAt);
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > PREPARED_PREVIEW_MAX_AGE_MS) {
        throw new Error('The request preview expired. Refresh it before sending.');
    }
    if (String(snapshot.requestText || '') !== String(request.text || '')) {
        throw new Error('The message changed after preview. Refresh the preview before sending.');
    }
    if (stableJson(snapshot.files || []) !== stableJson(describeFiles(request.files))) {
        throw new Error(
            'The attachments changed after preview. Refresh the preview before sending.'
        );
    }
    if (snapshot.configurationFingerprint !== getConfigurationFingerprint(request)) {
        throw new Error('The request settings changed after preview. Refresh it before sending.');
    }

    const { preparedPromptSnapshot, ...runtimeRequest } = request;
    return {
        request: {
            ...runtimeRequest,
            ...(Array.isArray(snapshot.historyOverride)
                ? { historyOverride: snapshot.historyOverride }
                : {}),
        },
        buildResult: {
            systemInstruction: String(snapshot.systemInstruction || ''),
            userPrompt: String(request.text || ''),
            systemSections: Array.isArray(snapshot.systemSections) ? snapshot.systemSections : [],
        },
    };
}
