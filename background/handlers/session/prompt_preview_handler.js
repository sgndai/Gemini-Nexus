import { PromptBuilder } from './prompt/builder.js';
import { createPreparedPromptSnapshot } from './prompt/prepared_preview.js';

export class PromptPreviewHandler {
    constructor(sessionManager, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.builder = new PromptBuilder(controlManager, mcpManager);
    }

    handle(request, sendResponse) {
        this.build(request)
            .then(({ preview, preparedPromptSnapshot }) => {
                sendResponse({
                    action: 'PROMPT_PREVIEW_RESULT',
                    requestId: request.requestId || null,
                    status: 'success',
                    preview,
                    preparedPromptSnapshot,
                });
            })
            .catch((error) => {
                console.error('[Gemini Nexus] Prompt preview failed:', error);
                sendResponse({
                    action: 'PROMPT_PREVIEW_RESULT',
                    requestId: request.requestId || null,
                    status: 'error',
                    error: error?.message || String(error),
                });
            });
        return true;
    }

    async build(request) {
        const buildResult = await this.builder.build(request);
        const preview = await this.sessionManager.buildPromptPreview(
            {
                ...request,
                text: buildResult.userPrompt,
                systemInstruction: buildResult.systemInstruction,
            },
            buildResult.systemSections
        );
        return {
            preview,
            preparedPromptSnapshot: createPreparedPromptSnapshot(request, buildResult),
        };
    }
}
