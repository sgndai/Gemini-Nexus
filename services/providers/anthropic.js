import {
    countUserAttachmentsByType,
    getDataUrlMime,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import { debugLog } from '../../shared/logging/debug.js';
import { readErrorMessage } from './openai_response_extractors.js';
import { readSseJson } from './sse.js';
import {
    getMessageAttachments,
    assertCurrentAttachmentsSupported,
    textWithUnsupportedFileNotice,
} from './shared/attachments.js';
import { normalizeBaseUrl, getDataUrlPayload } from './shared/urls.js';

const DEFAULT_MAX_TOKENS = 8192;
const THINKING_BUDGET_BY_LEVEL = Object.freeze({
    low: 1024,
    medium: 2048,
    high: 4096,
});
const ADAPTIVE_THINKING_MODEL_PATTERNS = Object.freeze([
    /^claude-jupiter(?:-|$)/i,
    /^claude-mythos(?:-|$)/i,
    /^claude-opus-4-(?:[7-9]|\d{2,})(?:-|$)/i,
]);

function buildUserContent(text, attachments, capabilities = null) {
    const normalized = capabilities
        ? getMessageAttachments({ role: 'user', attachments }, capabilities)
        : normalizeUserAttachments(attachments);
    const content = [];

    normalized
        .filter((attachment) => attachment.type.startsWith('image/'))
        .forEach((attachment) => {
            content.push({
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: attachment.type || getDataUrlMime(attachment.base64) || 'image/png',
                    data: getDataUrlPayload(attachment.base64),
                },
            });
        });

    const textContent = textWithUnsupportedFileNotice(text, normalized);
    if (textContent) {
        content.push({ type: 'text', text: textContent });
    }

    return content.length > 0 ? content : [{ type: 'text', text: '' }];
}

export function buildAnthropicMessages(prompt, history, files, capabilities = null) {
    const messages = [];

    if (Array.isArray(history)) {
        history.forEach((historyMessage) => {
            const role = historyMessage.role === 'ai' ? 'assistant' : 'user';
            const attachments = getMessageAttachments(historyMessage, capabilities);
            messages.push({
                role,
                content:
                    role === 'user'
                        ? buildUserContent(historyMessage.text, attachments, capabilities)
                        : [{ type: 'text', text: historyMessage.text || '' }],
            });
        });
    }

    messages.push({
        role: 'user',
        content: buildUserContent(prompt, files, capabilities),
    });

    return messages;
}

function shouldUseAdaptiveThinking(model) {
    const modelId = String(model || '').trim();
    return ADAPTIVE_THINKING_MODEL_PATTERNS.some((pattern) => pattern.test(modelId));
}

function getThinkingConfig(thinkingLevel, model) {
    const budgetTokens = THINKING_BUDGET_BY_LEVEL[thinkingLevel];
    if (!budgetTokens) return null;
    if (shouldUseAdaptiveThinking(model)) {
        return {
            thinking: { type: 'adaptive' },
            outputConfig: { effort: thinkingLevel },
        };
    }
    return {
        thinking: {
            type: 'enabled',
            budget_tokens: budgetTokens,
        },
    };
}

export function buildAnthropicRequest(prompt, systemInstruction, history, config, files) {
    const baseUrl = normalizeBaseUrl(config?.baseUrl);
    const apiKey = config?.apiKey || '';
    const model = config?.model || '';

    if (!baseUrl) throw new Error('Base URL is missing.');
    if (!apiKey) throw new Error('API Key is missing.');
    if (!model) throw new Error('Model ID is missing.');

    assertCurrentAttachmentsSupported(files);

    const payload = {
        model,
        messages: buildAnthropicMessages(prompt, history, files, config?.attachmentCapabilities),
        max_tokens: config?.maxTokens || DEFAULT_MAX_TOKENS,
        stream: true,
    };
    if (systemInstruction) payload.system = systemInstruction;

    const thinkingConfig = getThinkingConfig(config?.thinkingLevel, model);
    if (thinkingConfig) {
        payload.thinking = thinkingConfig.thinking;
        if (thinkingConfig.outputConfig) payload.output_config = thinkingConfig.outputConfig;
    }

    return {
        provider: 'anthropic',
        transport: 'anthropic-messages',
        model,
        method: 'POST',
        url: `${baseUrl}/messages`,
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': config?.anthropicVersion || '2023-06-01',
        },
        payload,
    };
}

function applyAnthropicStreamEvent(streamEvent, state, onUpdate) {
    if (streamEvent.type === 'content_block_delta') {
        const delta = streamEvent.delta || {};
        if (delta.type === 'text_delta' && delta.text) {
            state.text += delta.text;
            onUpdate(state.text, state.thoughts);
            return;
        }
        if (delta.type === 'thinking_delta' && delta.thinking) {
            state.thoughts += delta.thinking;
            onUpdate(state.text, state.thoughts);
            return;
        }
        if (delta.type === 'redacted_thinking_delta') {
            state.thoughts += state.thoughts ? '\n[redacted thinking]' : '[redacted thinking]';
            onUpdate(state.text, state.thoughts);
        }
        return;
    }

    if (streamEvent.type === 'error' && streamEvent.error?.message) {
        state.error = streamEvent.error.message;
    }
}

export async function sendAnthropicMessage(
    prompt,
    systemInstruction,
    history,
    config,
    files,
    signal,
    onUpdate
) {
    const request = buildAnthropicRequest(prompt, systemInstruction, history, config, files);
    debugLog(`[Anthropic API] Requesting ${request.model} at ${request.url}...`);

    const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: JSON.stringify(request.payload),
        signal,
    });

    if (!response.ok) {
        const errorText = await readErrorMessage(response);
        throw new Error(`API Error (${response.status}): ${errorText}`);
    }

    const state = {
        text: '',
        thoughts: '',
        error: null,
    };

    await readSseJson(response, (streamEvent) => {
        applyAnthropicStreamEvent(streamEvent, state, onUpdate);
    });

    if (state.error) {
        throw new Error(state.error);
    }

    return {
        text: state.text,
        thoughts: state.thoughts || null,
        sources: [],
        images: [],
        context: null,
    };
}
