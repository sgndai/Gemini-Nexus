import { normalizeUserAttachments } from './index.js';

export const TEXT_ATTACHMENT_MAX_CHARS = 80_000;
export const TEXT_ATTACHMENTS_TOTAL_MAX_CHARS = 160_000;

const TEXT_MIME_TYPES = new Set([
    'application/json',
    'text/css',
    'text/csv',
    'text/html',
    'text/javascript',
    'text/markdown',
    'text/plain',
    'text/x-python',
]);

const TEXT_EXTENSIONS = new Set([
    'txt',
    'md',
    'markdown',
    'csv',
    'json',
    'js',
    'py',
    'html',
    'htm',
    'css',
]);

const LANGUAGE_BY_EXTENSION = Object.freeze({
    txt: 'text',
    md: 'markdown',
    markdown: 'markdown',
    csv: 'csv',
    json: 'json',
    js: 'javascript',
    py: 'python',
    html: 'html',
    htm: 'html',
    css: 'css',
});

const IMAGE_MODEL_PATTERN =
    /(?:^|[/:._-])(?:vision|multimodal|omni|vl|4v|pixtral|llava)(?:$|[/:._-])|(?:^|\/)(?:gemini(?:[-.]|$)|claude[^/]*(?:3|4)|gpt-(?:4o|4\.1|5(?:\.\d+)?)(?:[-.]|$)|o[134](?:[-.]|$)|grok(?:[-.]|$)|qwen[^/]*(?:vl|omni)|glm-4v)/i;

function getExtension(name) {
    const match = String(name || '')
        .trim()
        .toLowerCase()
        .match(/\.([a-z0-9]+)$/);
    return match?.[1] || '';
}

function modelSupportsImages(provider, model) {
    const normalizedProvider = String(provider || '').trim();
    const normalizedModel = String(model || '').trim();

    if (normalizedProvider === 'official' || normalizedProvider === 'web') return true;
    if (normalizedProvider === 'anthropic') return true;
    if (normalizedProvider === 'deepseek') return false;

    if (normalizedProvider === 'dashscope') {
        return /(?:qwen[^/]*(?:vl|omni)|vision|multimodal)/i.test(normalizedModel);
    }
    if (normalizedProvider === 'zhipu') {
        return /(?:glm-4v|vision|multimodal)/i.test(normalizedModel);
    }

    return IMAGE_MODEL_PATTERN.test(normalizedModel);
}

export function getAttachmentCapabilities(provider, model) {
    const normalizedProvider = String(provider || '').trim() || 'web';
    const normalizedModel = String(model || '').trim();

    return Object.freeze({
        provider: normalizedProvider,
        model: normalizedModel,
        imageInput: modelSupportsImages(normalizedProvider, normalizedModel),
        nativeDocuments: normalizedProvider === 'official',
        localTextFiles: true,
    });
}

export function isPdfAttachment(attachment) {
    return attachment?.type === 'application/pdf' || getExtension(attachment?.name) === 'pdf';
}

export function isTextAttachment(attachment) {
    const mimeType = String(attachment?.type || '').toLowerCase();
    return TEXT_MIME_TYPES.has(mimeType) || TEXT_EXTENSIONS.has(getExtension(attachment?.name));
}

function decodeBase64Payload(payload) {
    const binary = atob(payload.replace(/\s+/g, ''));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^\uFEFF/, '');
}

export function readTextAttachment(attachment) {
    if (typeof attachment?.textContent === 'string') return attachment.textContent;

    const dataUrl = String(attachment?.base64 || '');
    const commaIndex = dataUrl.indexOf(',');
    if (!dataUrl.startsWith('data:') || commaIndex < 0) {
        throw new Error('Attachment does not contain a readable data URL.');
    }

    const metadata = dataUrl.slice(0, commaIndex);
    const payload = dataUrl.slice(commaIndex + 1);
    return metadata.includes(';base64')
        ? decodeBase64Payload(payload)
        : decodeURIComponent(payload);
}

function createFence(content) {
    const longest = (String(content).match(/`+/g) || []).reduce(
        (length, run) => Math.max(length, run.length),
        2
    );
    return '`'.repeat(Math.max(3, longest + 1));
}

export function formatTextAttachmentBlock(attachment, content) {
    const extension = getExtension(attachment?.name);
    const language = LANGUAGE_BY_EXTENSION[extension] || 'text';
    const fence = createFence(content);
    const name = String(attachment?.name || 'attachment.txt')
        .replace(/[\r\n]+/g, ' ')
        .trim();
    return [`[Attached text file: ${name}]`, `${fence}${language}`, content, fence].join('\n');
}

export function appendAttachmentTextBlocks(text, blocks) {
    const normalizedBlocks = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
    if (normalizedBlocks.length === 0) return String(text || '');
    return [String(text || '').trim(), ...normalizedBlocks].filter(Boolean).join('\n\n');
}

export function appendStoredTextAttachments(text, attachments) {
    const blocks = normalizeUserAttachments(attachments)
        .filter(
            (attachment) =>
                attachment.delivery === 'text' && typeof attachment.textContent === 'string'
        )
        .map((attachment) => formatTextAttachmentBlock(attachment, attachment.textContent));
    return appendAttachmentTextBlocks(text, blocks);
}

export async function prepareAttachmentsForRequest(
    attachments,
    provider,
    model,
    {
        maxCharsPerFile = TEXT_ATTACHMENT_MAX_CHARS,
        maxTotalChars = TEXT_ATTACHMENTS_TOTAL_MAX_CHARS,
    } = {}
) {
    const capabilities = getAttachmentCapabilities(provider, model);
    const normalized = normalizeUserAttachments(attachments);
    const requestFiles = [];
    const historyAttachments = [];
    const textBlocks = [];
    const feedback = {
        ignoredImages: [],
        skippedPdfs: [],
        skippedUnsupported: [],
        skippedTooLarge: [],
        readFailures: [],
        injectedTextFiles: [],
        maxCharsPerFile,
        maxTotalChars,
    };
    let totalTextChars = 0;

    for (const attachment of normalized) {
        if (attachment.type.startsWith('image/')) {
            if (capabilities.imageInput) {
                requestFiles.push(attachment);
                historyAttachments.push(attachment);
            } else {
                feedback.ignoredImages.push(attachment.name);
            }
            continue;
        }

        if (isPdfAttachment(attachment)) {
            if (capabilities.nativeDocuments) {
                requestFiles.push(attachment);
                historyAttachments.push(attachment);
            } else {
                feedback.skippedPdfs.push(attachment.name);
            }
            continue;
        }

        if (isTextAttachment(attachment)) {
            if (capabilities.nativeDocuments) {
                requestFiles.push(attachment);
                historyAttachments.push(attachment);
                continue;
            }

            if (!capabilities.localTextFiles) {
                feedback.skippedUnsupported.push(attachment.name);
                continue;
            }

            try {
                const content = readTextAttachment(attachment);
                if (
                    content.length > maxCharsPerFile ||
                    totalTextChars + content.length > maxTotalChars
                ) {
                    feedback.skippedTooLarge.push(attachment.name);
                    continue;
                }

                totalTextChars += content.length;
                textBlocks.push(formatTextAttachmentBlock(attachment, content));
                historyAttachments.push({
                    ...attachment,
                    delivery: 'text',
                    textContent: content,
                });
                feedback.injectedTextFiles.push(attachment.name);
            } catch {
                feedback.readFailures.push(attachment.name);
            }
            continue;
        }

        if (capabilities.nativeDocuments) {
            requestFiles.push(attachment);
            historyAttachments.push(attachment);
        } else {
            feedback.skippedUnsupported.push(attachment.name);
        }
    }

    return {
        capabilities,
        requestFiles,
        historyAttachments,
        textBlocks,
        feedback,
    };
}

export function filterAttachmentsForCapabilities(attachments, capabilities) {
    const normalized = normalizeUserAttachments(attachments);
    return normalized.filter((attachment) => {
        if (attachment.type.startsWith('image/')) return capabilities?.imageInput === true;
        if (attachment.delivery === 'text' && typeof attachment.textContent === 'string') {
            return true;
        }
        return capabilities?.nativeDocuments === true;
    });
}
