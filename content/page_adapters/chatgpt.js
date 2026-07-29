(function () {
    const SUPPORTED_HOSTS = new Set(['chatgpt.com', 'chat.openai.com']);
    const REQUEST_TIMEOUT_MS = 20000;
    const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
    const DEFAULT_RECENT_ROUNDS = 10;
    const MAX_RECENT_ROUNDS = 500;
    const UNIT_PREVIEW_LIMIT = 120;
    const CONVERSATION_TURN_SELECTOR =
        '[data-message-author-role], article[data-testid^="conversation-turn"]';
    let conversationCache = null;
    let cacheDirty = false;
    let cacheObserverInstalled = false;
    let cacheInvalidationTimer = null;

    class ChatGptPageAdapterError extends Error {
        constructor(message, code = 'CHATGPT_PAGE_ADAPTER_ERROR') {
            super(message);
            this.name = 'ChatGptPageAdapterError';
            this.code = code;
            this.adapter = 'chatgpt';
        }
    }

    function toUrl(value = window.location.href) {
        try {
            return value instanceof URL ? value : new URL(String(value), window.location.href);
        } catch {
            return null;
        }
    }

    function matches(value = window.location.href) {
        const url = toUrl(value);
        return Boolean(url && SUPPORTED_HOSTS.has(url.hostname));
    }

    function extractConversationId(value = window.location.href) {
        const url = toUrl(value);
        if (!url || !matches(url)) return null;
        // ChatGPT uses both /c/<id> and nested routes such as
        // /g/<project-or-gpt-id>/c/<id>. Match the conversation segment
        // anywhere in the pathname instead of requiring it at the root.
        const match = /(?:^|\/)c\/([0-9a-f][0-9a-f-]{10,})(?:\/|$)/i.exec(url.pathname);
        return match ? match[1] : null;
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function fetchJson(url, options = {}) {
        let lastError = null;

        for (let attempt = 0; attempt < 3; attempt += 1) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

            try {
                const response = await fetch(url, {
                    credentials: 'include',
                    ...options,
                    signal: controller.signal,
                });

                if (response.ok) return await response.json();

                const error = new ChatGptPageAdapterError(
                    `ChatGPT request failed (HTTP ${response.status}).`,
                    `CHATGPT_HTTP_${response.status}`
                );
                lastError = error;

                if (!RETRYABLE_STATUS.has(response.status) || attempt === 2) {
                    throw error;
                }

                const retryAfterSeconds = Number(response.headers.get('retry-after'));
                const delay =
                    retryAfterSeconds > 0
                        ? retryAfterSeconds * 1000
                        : Math.min(500 * 2 ** attempt, 3000);
                await sleep(delay);
            } catch (error) {
                if (error?.name === 'AbortError') {
                    lastError = new ChatGptPageAdapterError(
                        'ChatGPT conversation request timed out.',
                        'CHATGPT_REQUEST_TIMEOUT'
                    );
                } else {
                    lastError = error;
                }

                if (attempt === 2 || error instanceof ChatGptPageAdapterError) {
                    throw lastError;
                }
                await sleep(Math.min(500 * 2 ** attempt, 3000));
            } finally {
                clearTimeout(timeout);
            }
        }

        throw lastError || new ChatGptPageAdapterError('Unable to read ChatGPT conversation.');
    }

    async function getAccessToken() {
        const session = await fetchJson(`${window.location.origin}/api/auth/session`);
        const token = typeof session?.accessToken === 'string' ? session.accessToken.trim() : '';
        if (!token) {
            throw new ChatGptPageAdapterError(
                'ChatGPT login token is unavailable. Please sign in and try again.',
                'CHATGPT_ACCESS_TOKEN_MISSING'
            );
        }
        return token;
    }

    async function fetchConversation(conversationId, token) {
        return await fetchJson(
            `${window.location.origin}/backend-api/conversation/${encodeURIComponent(conversationId)}`,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            }
        );
    }

    function elementContainsConversationTurn(element) {
        if (!element || element.nodeType !== 1) return false;
        return Boolean(
            element.matches?.(CONVERSATION_TURN_SELECTOR) ||
            element.querySelector?.(CONVERSATION_TURN_SELECTOR)
        );
    }

    function nodeTouchesConversationTurn(node) {
        if (!node) return false;
        const element = node.nodeType === 1 ? node : node.parentElement;
        if (!element) return false;
        return Boolean(
            elementContainsConversationTurn(element) ||
            element.closest?.(CONVERSATION_TURN_SELECTOR)
        );
    }

    function mutationTouchesConversationTurn(mutation) {
        if (nodeTouchesConversationTurn(mutation.target)) return true;
        return [...mutation.addedNodes, ...mutation.removedNodes].some(nodeTouchesConversationTurn);
    }

    function notifyConversationChanged(reason = 'conversation-mutation') {
        if (cacheInvalidationTimer !== null) {
            window.clearTimeout(cacheInvalidationTimer);
        }
        cacheInvalidationTimer = window.setTimeout(() => {
            cacheInvalidationTimer = null;
            const sendMessage = globalThis.chrome?.runtime?.sendMessage;
            if (typeof sendMessage !== 'function') return;
            Promise.resolve(
                sendMessage.call(globalThis.chrome.runtime, {
                    action: 'CONTENT_PAGE_CONTEXT_INVALIDATED',
                    adapter: 'chatgpt',
                    conversationId: extractConversationId(),
                    reason,
                })
            ).catch(() => {});
        }, 100);
    }

    function invalidateConversationCache(reason) {
        cacheDirty = true;
        notifyConversationChanged(reason);
    }

    function installCacheInvalidationObserver() {
        if (cacheObserverInstalled) return;
        cacheObserverInstalled = true;

        window.addEventListener('popstate', () => {
            invalidateConversationCache('route-change');
        });

        if (typeof MutationObserver === 'undefined' || !document.documentElement) return;
        const observer = new MutationObserver((mutations) => {
            if (mutations.some(mutationTouchesConversationTurn)) {
                invalidateConversationCache('conversation-mutation');
            }
        });
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    }

    async function loadConversation(conversationId, options = {}) {
        installCacheInvalidationObserver();
        const forceRefresh = options.forceRefresh === true;
        if (
            !forceRefresh &&
            !cacheDirty &&
            conversationCache?.conversationId === conversationId &&
            conversationCache.conversation
        ) {
            return conversationCache;
        }

        const token = await getAccessToken();
        const conversation = await fetchConversation(conversationId, token);
        conversationCache = {
            conversationId,
            conversation,
            snapshotKey: `${conversationId}:${conversation?.current_node || ''}:${conversation?.update_time || ''}`,
            loadedAt: Date.now(),
        };
        cacheDirty = false;
        return conversationCache;
    }

    function findLatestLeaf(mapping) {
        const nodes = mapping || {};
        const referencedParents = new Set();
        let bestId = null;
        let bestTime = Number.NEGATIVE_INFINITY;

        for (const node of Object.values(nodes)) {
            if (node?.parent) referencedParents.add(node.parent);
        }

        for (const [nodeId, node] of Object.entries(nodes)) {
            if (
                (Array.isArray(node?.children) && node.children.length > 0) ||
                referencedParents.has(nodeId)
            ) {
                continue;
            }
            const createdAt = Number(node?.message?.create_time) || 0;
            if (createdAt >= bestTime) {
                bestTime = createdAt;
                bestId = nodeId;
            }
        }

        return bestId;
    }

    function isVisibleMessage(message) {
        if (!message || typeof message !== 'object') return false;
        if (message.metadata?.is_visually_hidden_from_conversation === true) return false;

        const role = message.author?.role;
        if (role !== 'user' && role !== 'assistant') return false;

        const content = message.content || {};
        const contentType = content.content_type;
        if (
            contentType === 'user_editable_context' ||
            contentType === 'model_editable_context' ||
            contentType === 'reasoning_recap' ||
            contentType === 'thoughts'
        ) {
            return false;
        }

        if (contentType === 'text' || contentType === 'multimodal_text') {
            const parts = Array.isArray(content.parts) ? content.parts : [];
            const hasContent = parts.some((part) => {
                if (typeof part === 'string') return part.trim() !== '';
                return part && typeof part === 'object';
            });
            if (!hasContent) return false;
        }

        return true;
    }

    function traceConversationBranch(conversation) {
        const mapping = conversation?.mapping || {};
        let cursor = conversation?.current_node || findLatestLeaf(mapping);
        const branchMessages = [];
        const visited = new Set();

        while (cursor && !visited.has(cursor)) {
            visited.add(cursor);
            const node = mapping[cursor];
            if (!node) break;
            if (node.message) branchMessages.push(node.message);
            cursor = node.parent || null;
        }

        branchMessages.reverse();
        return {
            visitedNodeCount: visited.size,
            branchMessages,
            visibleMessages: branchMessages.filter(isVisibleMessage),
        };
    }

    function linearizeConversation(conversation) {
        return traceConversationBranch(conversation).visibleMessages;
    }

    function groupTurns(messages) {
        const turns = [];

        for (const message of messages) {
            const role = message.author?.role === 'user' ? 'user' : 'assistant';
            const previous = turns[turns.length - 1];
            if (previous?.role === role) {
                previous.messages.push(message);
            } else {
                turns.push({ role, messages: [message] });
            }
        }

        return turns;
    }

    function groupQuestionAnswerRounds(messages) {
        const rounds = [];
        let current = null;

        for (const message of messages) {
            const role = message.author?.role === 'user' ? 'user' : 'assistant';
            if (role === 'user') {
                if (!current || current.assistantMessages.length > 0) {
                    current = {
                        userMessages: [],
                        assistantMessages: [],
                    };
                    rounds.push(current);
                }
                current.userMessages.push(message);
                continue;
            }

            if (!current) {
                current = {
                    userMessages: [],
                    assistantMessages: [],
                };
                rounds.push(current);
            }
            current.assistantMessages.push(message);
        }

        return rounds.filter(
            (round) => round.userMessages.length > 0 || round.assistantMessages.length > 0
        );
    }

    function rawMessageText(message) {
        const content = message?.content || {};
        if (content.content_type === 'code') return String(content.text || '');
        if (!Array.isArray(content.parts)) return '';
        return content.parts
            .filter((part) => typeof part === 'string')
            .join('\n')
            .trim();
    }

    function messageAssetCount(message) {
        const inline = Array.isArray(message?.content?.parts)
            ? message.content.parts.filter(
                  (part) => part && typeof part === 'object' && assetIdFromPart(part)
              ).length
            : 0;
        const attachments = Array.isArray(message?.metadata?.attachments)
            ? message.metadata.attachments.length
            : 0;
        return inline + attachments;
    }

    function makeRoundId(round, index) {
        const firstMessage = round.userMessages[0] || round.assistantMessages[0];
        return `round-${firstMessage?.id || index + 1}`;
    }

    function summarizeText(value, limit = UNIT_PREVIEW_LIMIT) {
        const normalized = String(value || '')
            .replace(/\s+/g, ' ')
            .trim();
        if (normalized.length <= limit) return normalized;
        return `${normalized.slice(0, Math.max(0, limit - 1))}…`;
    }

    function buildRoundUnits(rounds) {
        return rounds.map((round, index) => {
            const userText = round.userMessages.map(rawMessageText).filter(Boolean).join('\n');
            const assistantText = round.assistantMessages
                .map(rawMessageText)
                .filter(Boolean)
                .join('\n');
            const allMessages = [...round.userMessages, ...round.assistantMessages];
            return {
                id: makeRoundId(round, index),
                index: index + 1,
                userPreview: summarizeText(userText),
                assistantPreview: summarizeText(assistantText),
                preview: summarizeText(userText || assistantText),
                messageCount: allMessages.length,
                userMessageCount: round.userMessages.length,
                assistantMessageCount: round.assistantMessages.length,
                characterCount: allMessages.reduce(
                    (total, message) => total + rawMessageText(message).length,
                    0
                ),
                assetCount: allMessages.reduce(
                    (total, message) => total + messageAssetCount(message),
                    0
                ),
            };
        });
    }

    function normalizeSelection(selection, rounds) {
        const total = rounds.length;
        const requested = selection && typeof selection === 'object' ? selection : {};
        const mode = ['all', 'recent', 'range', 'manual'].includes(requested.mode)
            ? requested.mode
            : 'recent';
        const roleMode = requested.roleMode === 'user-only' ? 'user-only' : 'all';
        // Keep the user's portable preference intact even when the current
        // conversation contains fewer rounds. Selection naturally returns all
        // available entries, while another conversation can still use the
        // originally requested count (for example, 10 instead of being reduced
        // permanently to 6).
        const count = Math.max(
            1,
            Math.min(MAX_RECENT_ROUNDS, Number(requested.count) || DEFAULT_RECENT_ROUNDS)
        );
        const start = Math.max(1, Math.min(total || 1, Number(requested.start) || 1));
        const end = Math.max(
            start,
            Math.min(total || start, Number(requested.end) || total || start)
        );
        const availableIds = new Set(rounds.map((round, index) => makeRoundId(round, index)));
        const unitIds = Array.isArray(requested.unitIds)
            ? [...new Set(requested.unitIds.map(String))].filter((id) => availableIds.has(id))
            : [];

        return {
            mode,
            roleMode,
            count,
            start,
            end,
            unitIds,
        };
    }

    function selectRoundEntries(rounds, selection) {
        const entries = rounds.map((round, index) => ({
            round,
            index,
            id: makeRoundId(round, index),
        }));

        if (selection.mode === 'all') return entries;
        if (selection.mode === 'range') {
            return entries.slice(selection.start - 1, selection.end);
        }
        if (selection.mode === 'manual') {
            const selectedIds = new Set(selection.unitIds);
            return entries.filter((entry) => selectedIds.has(entry.id));
        }
        return entries.slice(Math.max(0, entries.length - selection.count));
    }

    function escapeLinkLabel(value) {
        return String(value || '').replace(/([\[\]])/g, '\\$1');
    }

    function sourceLabel(item) {
        const attribution = String(item?.attribution || '').trim();
        if (attribution) return attribution;
        try {
            return new URL(item.url).hostname.replace(/^www\./, '');
        } catch {
            return String(item?.title || item?.url || 'source');
        }
    }

    function referenceItems(reference) {
        if (Array.isArray(reference?.items) && reference.items.length > 0) {
            return reference.items;
        }
        return Array.isArray(reference?.fallback_items) ? reference.fallback_items : [];
    }

    function addSources(references, sourceMap) {
        for (const reference of references || []) {
            for (const item of referenceItems(reference)) {
                const url = typeof item?.url === 'string' ? item.url.trim() : '';
                if (!url || sourceMap.has(url)) continue;
                sourceMap.set(url, {
                    title: String(item.title || '').trim() || url,
                    url,
                });
            }
        }
    }

    function renderReference(reference) {
        const links = referenceItems(reference)
            .filter((item) => typeof item?.url === 'string' && item.url.trim() !== '')
            .map((item) => `[${escapeLinkLabel(sourceLabel(item))}](${item.url})`);
        return links.length > 0 ? `（${links.join('，')}）` : '';
    }

    function cleanReferenceMarkers(text) {
        return String(text || '')
            .replace(/[\uE000-\uF8FF]/g, '')
            .replace(/【[^【】\n]*†[^【】\n]*】/g, '');
    }

    function renderProse(rawText, references, sourceMap) {
        let text = String(rawText || '');
        addSources(references, sourceMap);

        for (const reference of references || []) {
            const marker =
                typeof reference?.matched_text === 'string' ? reference.matched_text : '';
            if (!marker || !text.includes(marker)) continue;
            text = text.split(marker).join(renderReference(reference));
        }

        return cleanReferenceMarkers(text).trim();
    }

    function codeFence(code, language = '') {
        const source = String(code || '').replace(/\n$/, '');
        const longestRun = (source.match(/`+/g) || []).reduce(
            (maximum, run) => Math.max(maximum, run.length),
            2
        );
        const fence = '`'.repeat(Math.max(3, longestRun + 1));
        return `${fence}${language}\n${source}\n${fence}`;
    }

    function assetIdFromPart(part) {
        const pointer = typeof part?.asset_pointer === 'string' ? part.asset_pointer : '';
        if (!pointer) return '';
        const segments = pointer.split('//');
        return segments[segments.length - 1] || '';
    }

    function registerAsset(assetMap, asset) {
        if (!asset?.fileId) return null;
        const existing = assetMap.get(asset.fileId);
        if (existing) return existing;
        const normalized = {
            fileId: asset.fileId,
            kind: asset.kind === 'image' ? 'image' : 'file',
            name: asset.name || null,
            mime: asset.mime || null,
            sizeBytes: Number.isFinite(asset.sizeBytes) ? asset.sizeBytes : null,
            messageId: asset.messageId || null,
            position: Number.isInteger(asset.position) ? asset.position : null,
        };
        assetMap.set(normalized.fileId, normalized);
        return normalized;
    }

    function renderAssetPlaceholder(asset) {
        const label = asset?.name || asset?.fileId || 'attachment';
        return asset?.kind === 'image'
            ? `[ChatGPT image attachment: ${label}]`
            : `[ChatGPT file attachment: ${label}]`;
    }

    function renderMessage(message, context) {
        const content = message.content || {};
        const references = message.metadata?.content_references || [];
        const blocks = [];
        const inlineAssetIds = new Set();

        if (message.author?.role === 'assistant' && (message.recipient || 'all') !== 'all') {
            return null;
        }

        if (content.content_type === 'text') {
            const text = (content.parts || [])
                .filter((part) => typeof part === 'string')
                .join('\n');
            const rendered = renderProse(text, references, context.sources);
            if (rendered) blocks.push(rendered);
        } else if (content.content_type === 'multimodal_text') {
            (content.parts || []).forEach((part, position) => {
                if (typeof part === 'string') {
                    const rendered = renderProse(part, references, context.sources);
                    if (rendered) blocks.push(rendered);
                    return;
                }

                const fileId = assetIdFromPart(part);
                if (!fileId) return;
                const asset = registerAsset(context.assets, {
                    fileId,
                    kind: 'image',
                    sizeBytes: part.size_bytes,
                    messageId: message.id,
                    position,
                });
                if (asset) {
                    inlineAssetIds.add(fileId);
                    blocks.push(renderAssetPlaceholder(asset));
                }
            });
        } else if (content.content_type === 'code') {
            blocks.push(codeFence(content.text || '', String(content.language || '').trim()));
        } else {
            const fallbackText = Array.isArray(content.parts)
                ? content.parts.filter((part) => typeof part === 'string').join('\n')
                : '';
            const rendered = renderProse(fallbackText, references, context.sources);
            if (rendered) blocks.push(rendered);
        }

        const attachments = Array.isArray(message.metadata?.attachments)
            ? message.metadata.attachments
            : [];
        for (const [position, attachment] of attachments.entries()) {
            if (!attachment?.id || inlineAssetIds.has(attachment.id)) continue;
            const asset = registerAsset(context.assets, {
                fileId: attachment.id,
                kind: String(attachment.mime_type || '').startsWith('image/') ? 'image' : 'file',
                name: attachment.name,
                mime: attachment.mime_type,
                sizeBytes: attachment.size,
                messageId: message.id,
                position,
            });
            if (asset) blocks.push(`- ${renderAssetPlaceholder(asset)}`);
        }

        return blocks.filter(Boolean).join('\n\n').trim() || null;
    }

    function conversationToMarkdown(conversation, fallbackId = '', options = {}) {
        const conversationId = String(
            conversation?.conversation_id || conversation?.id || fallbackId || ''
        );
        const title = String(conversation?.title || '').trim() || 'Untitled';
        const branch = traceConversationBranch(conversation);
        const allMessages = branch.visibleMessages;
        const rounds = groupQuestionAnswerRounds(allMessages);
        const selection = normalizeSelection(options.selection || { mode: 'all' }, rounds);
        const selectedEntries = selectRoundEntries(rounds, selection);
        const context = {
            sources: new Map(),
            assets: new Map(),
        };
        const selectedMessages = [];

        const sections = [
            '# ChatGPT Conversation',
            `- Title: ${title}`,
            `- Conversation ID: ${conversationId}`,
            `- Selected rounds: ${selectedEntries.length}/${rounds.length}`,
        ];

        for (const entry of selectedEntries) {
            const roundMessages =
                selection.roleMode === 'user-only'
                    ? entry.round.userMessages
                    : [...entry.round.userMessages, ...entry.round.assistantMessages];
            if (roundMessages.length === 0) continue;
            selectedMessages.push(...roundMessages);
            sections.push(`## Round ${entry.index + 1}`);

            const userMessages = roundMessages.filter((message) => message.author?.role === 'user');
            const assistantMessages = roundMessages.filter(
                (message) => message.author?.role === 'assistant'
            );

            if (userMessages.length > 0) {
                const rendered = userMessages
                    .map((message) => renderMessage(message, context))
                    .filter(Boolean);
                if (rendered.length > 0) sections.push('### User', rendered.join('\n\n'));
            }
            if (assistantMessages.length > 0) {
                const rendered = assistantMessages
                    .map((message) => renderMessage(message, context))
                    .filter(Boolean);
                if (rendered.length > 0) sections.push('### Assistant', rendered.join('\n\n'));
            }
        }

        const sources = [...context.sources.values()];
        if (sources.length > 0) {
            sections.push(
                '## Sources',
                sources
                    .map((source) => `- [${escapeLinkLabel(source.title)}](${source.url})`)
                    .join('\n')
            );
        }

        const markdown = `${sections.filter(Boolean).join('\n\n').trim()}\n`;
        return {
            markdown,
            messages: selectedMessages,
            allMessages,
            turns: groupTurns(selectedMessages),
            rounds,
            selectedRounds: selectedEntries,
            units: buildRoundUnits(rounds),
            selection,
            assets: [...context.assets.values()],
            title,
            conversationId,
            branch,
        };
    }

    function renderSelection(conversation, selection, fallbackId = '') {
        return conversationToMarkdown(conversation, fallbackId, { selection });
    }

    async function extract(options = {}) {
        const startedAt = performance.now();
        const conversationId = extractConversationId();
        if (!conversationId) {
            throw new ChatGptPageAdapterError(
                'Open a ChatGPT conversation whose URL contains /c/<conversation-id>, including project or custom GPT conversations.',
                'CHATGPT_CONVERSATION_ID_MISSING'
            );
        }

        const snapshot = await loadConversation(conversationId, options);
        const conversation = snapshot.conversation;
        const converted = conversationToMarkdown(conversation, conversationId, {
            selection: options.selection || {
                mode: 'recent',
                count: DEFAULT_RECENT_ROUNDS,
                roleMode: 'all',
            },
        });
        const userMessageCount = converted.messages.filter(
            (message) => message.author?.role === 'user'
        ).length;
        const assistantMessageCount = converted.messages.filter(
            (message) => message.author?.role === 'assistant'
        ).length;
        const totalUserMessageCount = converted.allMessages.filter(
            (message) => message.author?.role === 'user'
        ).length;
        const totalAssistantMessageCount = converted.allMessages.filter(
            (message) => message.author?.role === 'assistant'
        ).length;
        const metadata = {
            conversationId: converted.conversationId,
            title: converted.title,
            visitedNodeCount: converted.branch.visitedNodeCount,
            branchMessageCount: converted.branch.branchMessages.length,
            messageCount: converted.messages.length,
            totalMessageCount: converted.allMessages.length,
            userMessageCount,
            totalUserMessageCount,
            assistantMessageCount,
            totalAssistantMessageCount,
            questionAnswerRoundCount: converted.selectedRounds.length,
            totalQuestionAnswerRoundCount: converted.rounds.length,
            roleTurnCount: converted.turns.length,
            characterCount: converted.markdown.length,
            assetCount: converted.assets.length,
            currentNode: conversation?.current_node || null,
            updatedAt: conversation?.update_time || null,
            readDurationMs: Math.round(performance.now() - startedAt),
            selection: converted.selection,
            snapshotKey: snapshot.snapshotKey,
        };

        if (typeof options.onAssetsCollected === 'function') {
            await options.onAssetsCollected(converted.assets, {
                adapter: 'chatgpt',
                metadata,
            });
        }

        return {
            content: converted.markdown,
            adapter: 'chatgpt',
            metadata,
            units: converted.units,
            selection: converted.selection,
            snapshotKey: snapshot.snapshotKey,
            assets: converted.assets,
            complete: true,
        };
    }

    window.GeminiChatGptPageAdapter = {
        id: 'chatgpt',
        matches,
        extract,
        extractConversationId,
        linearizeConversation,
        conversationToMarkdown,
        renderSelection,
        traceConversationBranch,
        groupQuestionAnswerRounds,
        normalizeSelection,
        buildRoundUnits,
    };
})();
