import {
    getImageAttachmentDataUrls,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import { getMessageAttachments, textWithUnsupportedFileNotice } from './shared/attachments.js';

export { normalizeBaseUrl } from './shared/urls.js';

function buildOpenAIContent(text, images) {
    if (!images || images.length === 0) {
        return text || '';
    }

    const content = [];
    images.forEach((imageUrl) => {
        content.push({
            type: 'image_url',
            image_url: {
                url: imageUrl,
                detail: 'high',
            },
        });
    });

    if (text) {
        content.push({ type: 'text', text });
    }

    return content;
}

function buildOpenAIUserContent(text, attachments, capabilities = null) {
    const normalizedAttachments = capabilities
        ? getMessageAttachments({ role: 'user', attachments }, capabilities)
        : normalizeUserAttachments(attachments);
    return buildOpenAIContent(
        textWithUnsupportedFileNotice(text, normalizedAttachments),
        getImageAttachmentDataUrls(normalizedAttachments)
    );
}

function buildResponsesContent(text, images) {
    if (!images || images.length === 0) {
        return text || '';
    }

    const content = [];
    images.forEach((imageUrl) => {
        content.push({
            type: 'input_image',
            image_url: imageUrl,
            detail: 'high',
        });
    });

    if (text) {
        content.push({ type: 'input_text', text });
    }

    return content;
}

function buildResponsesUserContent(text, attachments, capabilities = null) {
    const normalizedAttachments = capabilities
        ? getMessageAttachments({ role: 'user', attachments }, capabilities)
        : normalizeUserAttachments(attachments);
    return buildResponsesContent(
        textWithUnsupportedFileNotice(text, normalizedAttachments),
        getImageAttachmentDataUrls(normalizedAttachments)
    );
}

export function buildChatMessages(prompt, systemInstruction, history, files, capabilities = null) {
    const messages = [];

    if (systemInstruction) {
        messages.push({ role: 'system', content: systemInstruction });
    }

    if (Array.isArray(history)) {
        history.forEach((historyMessage) => {
            const attachments = getMessageAttachments(historyMessage, capabilities);
            messages.push({
                role: historyMessage.role === 'ai' ? 'assistant' : 'user',
                content:
                    historyMessage.role === 'user'
                        ? buildOpenAIUserContent(historyMessage.text, attachments, capabilities)
                        : buildOpenAIContent(historyMessage.text, []),
            });
        });
    }

    messages.push({
        role: 'user',
        content: buildOpenAIUserContent(prompt, files, capabilities),
    });

    return messages;
}

export function hasImageAttachmentsInRequest(history, files, capabilities = null) {
    const currentFiles = capabilities
        ? getMessageAttachments({ role: 'user', attachments: files }, capabilities)
        : files;
    if (getImageAttachmentDataUrls(currentFiles).length > 0) return true;
    return (Array.isArray(history) ? history : []).some(
        (historyMessage) =>
            getImageAttachmentDataUrls(getMessageAttachments(historyMessage, capabilities)).length >
            0
    );
}

export function buildResponsesInput(prompt, history, files, capabilities = null) {
    const input = [];

    if (Array.isArray(history)) {
        history.forEach((historyMessage) => {
            const attachments = getMessageAttachments(historyMessage, capabilities);
            input.push({
                role: historyMessage.role === 'ai' ? 'assistant' : 'user',
                content:
                    historyMessage.role === 'user'
                        ? buildResponsesUserContent(historyMessage.text, attachments, capabilities)
                        : buildResponsesContent(historyMessage.text, []),
            });
        });
    }

    input.push({
        role: 'user',
        content: buildResponsesUserContent(prompt, files, capabilities),
    });

    return input;
}
