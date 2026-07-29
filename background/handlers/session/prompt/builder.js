import { formatPageContextInstruction, getActiveTabContentDetails } from '../active_tab_content.js';
import { BROWSER_CONTROL_PREAMBLE } from './preamble.js';

export class PromptBuilder {
    constructor(controlManager, mcpManager) {
        this.controlManager = controlManager;
        this.mcpManager = mcpManager;
    }

    async build(request) {
        const isZh = String(request.uiLanguage || '')
            .toLowerCase()
            .startsWith('zh');
        const callerSystemInstruction = String(request.systemInstruction || '').trim();
        const systemSections = [];
        let systemPreamble = callerSystemInstruction ? `${callerSystemInstruction}\n\n` : '';
        if (callerSystemInstruction) {
            systemSections.push({
                id: 'caller-system',
                kind: 'system',
                label: isZh ? '系统指令与当前预设' : 'System instructions and active preset',
                text: callerSystemInstruction,
                parts: Array.isArray(request.systemInstructionParts)
                    ? request.systemInstructionParts
                    : [],
            });
        }

        if (request.includePageContext) {
            const targetTabId = this.controlManager ? this.controlManager.getTargetTabId() : null;
            const pageDetails = await getActiveTabContentDetails(targetTabId, {
                selection: request.pageContextSelection || null,
                // Normal sends and newly-created previews must read the latest
                // ChatGPT/Discourse source instead of reusing an adapter cache.
                // A send originating from the preview modal bypasses this build
                // path and reuses the exact reviewed snapshot.
                forceRefresh: true,
            });
            if (pageDetails?.content) {
                const pageInstruction = formatPageContextInstruction(pageDetails.content);
                systemPreamble += `${pageInstruction}\n\n`;
                systemSections.push({
                    id: 'page-context',
                    kind: 'page-context',
                    label: isZh ? '网页来源内容' : 'Webpage context',
                    text: pageInstruction,
                    adapter: pageDetails.adapter || null,
                    metadata: pageDetails.metadata || null,
                    selection: pageDetails.selection || null,
                    assets: Array.isArray(pageDetails.assets) ? pageDetails.assets : [],
                });
            }
        }

        if (request.enableBrowserControl) {
            let browserControlText = BROWSER_CONTROL_PREAMBLE;
            systemPreamble += BROWSER_CONTROL_PREAMBLE;

            if (this.controlManager) {
                try {
                    let url = null;
                    const targetTabId = this.controlManager.getTargetTabId();
                    if (targetTabId) {
                        try {
                            const tab = await chrome.tabs.get(targetTabId);
                            url = tab.url;
                        } catch {
                            // Locked tab disappeared; fall back to the active tab.
                        }
                    }

                    if (!url) {
                        const tabs = await chrome.tabs.query({
                            active: true,
                            lastFocusedWindow: true,
                        });
                        if (tabs.length > 0) url = tabs[0].url;
                    }

                    if (url) {
                        const urlText = `\n[Current Page URL]: ${url}\n`;
                        systemPreamble += urlText;
                        browserControlText += urlText;
                    }

                    const isFirst = await this._isFirstTurn(request.sessionId);
                    if (isFirst) {
                        const snapshot = await this.controlManager.getSnapshot();
                        if (
                            snapshot &&
                            typeof snapshot === 'string' &&
                            !snapshot.startsWith('Error')
                        ) {
                            const snapshotText = `
[Current Page Accessibility Tree]:
\`\`\`text
${snapshot}
\`\`\`
`;
                            systemPreamble += snapshotText;
                            browserControlText += snapshotText;
                        }
                    }
                } catch (error) {
                    console.warn('Auto-Injection failed:', error);
                }
            }

            systemSections.push({
                id: 'browser-control',
                kind: 'browser-control',
                label: isZh ? '浏览器控制指令' : 'Browser control instructions',
                text: browserControlText,
            });
        }

        if (request.enableMcpTools) {
            let mcpText = '';
            if (!request.enableBrowserControl) {
                mcpText += `[System: Tooling Enabled]\n`;
                mcpText += `You may call tools when helpful.\n\n`;
                mcpText += `**Output Format:**\n`;
                mcpText += `To use a tool, output a **single** JSON block at the end of your response:\n`;
                mcpText += `\`\`\`json\n{ "tool": "tool_name", "args": { ... } }\n\`\`\`\n\n`;
            }

            if (this.mcpManager) {
                try {
                    mcpText += await this.mcpManager.buildToolsPreamble(request);
                } catch (error) {
                    mcpText += `[External MCP Tools Error]: ${error.message}\n\n`;
                }
            } else {
                mcpText += `[External MCP Tools Error]: MCP manager not available.\n\n`;
            }
            systemPreamble += mcpText;
            systemSections.push({
                id: 'mcp-tools',
                kind: 'mcp-tools',
                label: isZh ? 'MCP 工具指令' : 'MCP tool instructions',
                text: mcpText,
            });
        }

        return {
            systemInstruction: systemPreamble,
            userPrompt: request.text,
            systemSections,
        };
    }

    /**
     * Checks if this is the first turn of the conversation (no AI replies yet).
     */
    async _isFirstTurn(sessionId) {
        if (!sessionId) return true; // No session ID implies new/ephemeral request
        try {
            const { geminiSessions = [] } = await chrome.storage.local.get(['geminiSessions']);
            const session = geminiSessions.find((storedSession) => storedSession.id === sessionId);
            if (!session) return true;

            // If there are no AI responses yet, this is the first turn being processed
            const hasAiResponse = session.messages.some((message) => message.role === 'ai');
            return !hasAiResponse;
        } catch {
            return true; // Default to true on error to be safe
        }
    }
}
