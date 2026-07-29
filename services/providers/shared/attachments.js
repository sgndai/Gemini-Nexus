/**
 * Shared provider utilities for attachment handling
 */

import {
    countUserAttachmentsByType,
    normalizeUserAttachments,
} from '../../../shared/attachments/index.js';
import {
    appendStoredTextAttachments,
    filterAttachmentsForCapabilities,
} from '../../../shared/attachments/capabilities.js';

/**
 * Extract attachments from a message object
 */
export function getMessageAttachments(message, capabilities = null) {
    if (message?.role !== 'user') return [];
    const attachments = normalizeUserAttachments(message?.attachments);
    if (attachments.length > 0) {
        return capabilities
            ? filterAttachmentsForCapabilities(attachments, capabilities)
            : attachments;
    }
    const legacy = normalizeUserAttachments(message?.image);
    return capabilities ? filterAttachmentsForCapabilities(legacy, capabilities) : legacy;
}

/**
 * Assert that current provider supports the given file types
 * @throws {Error} If non-image files are provided
 */
export function assertCurrentAttachmentsSupported(files, providerName = 'this provider') {
    const counts = countUserAttachmentsByType(files);
    if (counts.files === 0) return;

    throw new Error(
        `${providerName} supports image attachments only. Remove non-image files or switch to Gemini Official/Web.`
    );
}

/**
 * Rehydrate text files that were locally converted before an earlier request.
 * Any remaining non-image attachment is represented by an explicit omission marker.
 */
export function textWithUnsupportedFileNotice(text, attachments) {
    const normalized = normalizeUserAttachments(attachments);
    const withStoredText = appendStoredTextAttachments(text, normalized);
    const unsupported = normalized.filter(
        (attachment) =>
            !attachment.type.startsWith('image/') &&
            !(attachment.delivery === 'text' && typeof attachment.textContent === 'string')
    );
    if (unsupported.length === 0) return withStoredText;

    const names = unsupported
        .map((attachment) => attachment.name)
        .filter(Boolean)
        .join(', ');
    const suffix = names ? `: ${names}` : '';
    const marker = `[${unsupported.length} unsupported file attachment(s) omitted${suffix}]`;
    return [withStoredText, marker].filter(Boolean).join('\n');
}
