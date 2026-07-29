// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatController } from './chat.js';
import { saveCodeBlockPreferencesToStorage } from '../../shared/messaging/index.js';
import { setRuntimeCodeBlockPreferences } from '../../shared/settings/code_blocks.js';

vi.mock('../render/clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

vi.mock('../../shared/messaging/index.js', () => ({
    saveCodeBlockPreferencesToStorage: vi.fn(),
}));

function setScrollMetrics(element, { scrollHeight, clientHeight, scrollTop }) {
    Object.defineProperty(element, 'scrollHeight', {
        configurable: true,
        value: scrollHeight,
    });
    Object.defineProperty(element, 'clientHeight', {
        configurable: true,
        value: clientHeight,
    });
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        writable: true,
        value: scrollTop,
    });
}

function createController() {
    const historyDiv = document.createElement('div');
    historyDiv.scrollTo = vi.fn(({ top }) => {
        historyDiv.scrollTop = top;
    });

    const statusDiv = document.createElement('div');
    const controller = new ChatController({
        historyDiv,
        inputFn: document.createElement('textarea'),
        sendBtn: document.createElement('button'),
        statusDiv,
    });

    return { controller, historyDiv, statusDiv };
}

describe('ChatController persistent page context status', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('restores the persistent summary after temporary and loading states', () => {
        const { controller, statusDiv } = createController();
        controller.setPageContextStatus('ChatGPT · 10 rounds', { adapter: 'chatgpt' });

        expect(statusDiv.textContent).toBe('ChatGPT · 10 rounds');
        expect(statusDiv.classList.contains('page-context-status')).toBe(true);

        controller.updateStatus('Temporary notice');
        expect(statusDiv.textContent).toBe('Temporary notice');

        controller.updateStatus('');
        expect(statusDiv.textContent).toBe('ChatGPT · 10 rounds');

        controller.setLoading(true);
        expect(statusDiv.textContent).toBe('');

        controller.setLoading(false);
        expect(statusDiv.textContent).toBe('ChatGPT · 10 rounds');
    });

    it('opens a diagnostics dialog from the persistent summary', () => {
        const { controller, statusDiv } = createController();
        controller.setPageContextStatus('ChatGPT diagnostics', {
            adapter: 'chatgpt',
            content: { messageCount: 12 },
        });

        statusDiv.click();

        const overlay = document.getElementById('page-context-diagnostics-overlay');
        expect(overlay.hidden).toBe(false);
        expect(overlay.querySelector('pre').textContent).toContain('messageCount');
    });

    it('keeps the modal shell fixed, closes cleanly, and reopens with current diagnostics', () => {
        const { controller, statusDiv } = createController();
        controller.setPageContextStatus('ChatGPT diagnostics', {
            adapter: 'chatgpt',
            content: { messageCount: 12 },
        });

        document.body.appendChild(statusDiv);
        statusDiv.focus();
        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');

        expect(overlay.querySelector('.page-context-diagnostics-header')).not.toBeNull();
        expect(overlay.querySelector('.page-context-diagnostics-body')).not.toBeNull();
        expect(overlay.querySelector('.page-context-diagnostics-actions')).not.toBeNull();
        expect(document.body.classList.contains('page-context-diagnostics-open')).toBe(true);

        overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(overlay.hidden).toBe(true);
        expect(document.body.classList.contains('page-context-diagnostics-open')).toBe(false);
        expect(document.activeElement).toBe(statusDiv);

        controller.setPageContextStatus('ChatGPT diagnostics updated', {
            adapter: 'chatgpt',
            content: { messageCount: 14 },
        });
        statusDiv.click();
        expect(overlay.hidden).toBe(false);
        expect(overlay.querySelector('pre').textContent).toContain('14');

        overlay.click();
        expect(overlay.hidden).toBe(true);
    });

    it('disables page context from the fixed action bar', () => {
        const { controller, statusDiv } = createController();
        const onDisable = vi.fn();
        controller.setPageContextSelectionCallbacks({ onDisable });
        controller.setPageContextStatus('ChatGPT diagnostics', { adapter: 'chatgpt' });

        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');
        overlay.querySelector('.page-context-diagnostics-disable').click();

        expect(onDisable).toHaveBeenCalledTimes(1);
        expect(overlay.hidden).toBe(true);
        expect(document.body.classList.contains('page-context-diagnostics-open')).toBe(false);
    });

    it('applies a ChatGPT round selection from the diagnostics dialog', () => {
        const { controller, statusDiv } = createController();
        const onApply = vi.fn();
        controller.setPageContextSelectionCallbacks({ onApply });
        controller.setPageContextStatus('ChatGPT selection', {
            adapter: 'chatgpt',
            sourceSelection: {
                current: { mode: 'recent', count: 10, roleMode: 'all' },
                units: Array.from({ length: 12 }, (_, index) => ({
                    id: `round-${index + 1}`,
                    index: index + 1,
                    preview: `Question ${index + 1}`,
                    messageCount: 2,
                    userMessageCount: 1,
                    characterCount: 20,
                    assetCount: 0,
                })),
            },
        });

        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');
        const countInput = overlay.querySelector('.page-context-selection-count');
        countInput.value = '5';
        countInput.dispatchEvent(new Event('input', { bubbles: true }));
        overlay.querySelector('.page-context-selection-apply').click();

        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ mode: 'recent', count: 5, roleMode: 'all' }),
            expect.objectContaining({ mode: 'summary' })
        );
        expect(overlay.hidden).toBe(true);
    });

    it('previews and applies LinuxDo top-liked and manual post selections', () => {
        const { controller, statusDiv } = createController();
        const onApply = vi.fn();
        controller.setPageContextSelectionCallbacks({ onApply });
        controller.setPageContextStatus('LinuxDo selection', {
            adapter: 'discourse',
            sourceSelection: {
                current: { mode: 'top-liked', count: 2, includeReplyAncestors: false },
                units: [
                    {
                        id: 'post-1',
                        index: 1,
                        postNumber: 1,
                        label: '#1 op',
                        preview: 'Main post',
                        isOp: true,
                        likeCount: 0,
                        importanceScore: 12,
                        characterCount: 20,
                        assetCount: 0,
                    },
                    {
                        id: 'post-2',
                        index: 2,
                        postNumber: 2,
                        label: '#2 alice',
                        preview: 'Liked reply',
                        username: 'alice',
                        likeCount: 8,
                        importanceScore: 30,
                        characterCount: 30,
                        assetCount: 1,
                    },
                    {
                        id: 'post-3',
                        index: 3,
                        postNumber: 3,
                        label: '#3 bob',
                        preview: 'Unliked reply',
                        username: 'bob',
                        likeCount: 0,
                        importanceScore: 2,
                        characterCount: 15,
                        assetCount: 0,
                    },
                ],
            },
        });

        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');
        expect(overlay.querySelector('.page-context-selection-role-row').hidden).toBe(true);
        expect(overlay.querySelector('.page-context-selection-mode').value).toBe('top-liked');
        expect(overlay.querySelector('.page-context-selection-summary').textContent).toBe(
            'discourseSelectionSummary'
        );

        const mode = overlay.querySelector('.page-context-selection-mode');
        mode.value = 'manual';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
        const checkboxes = overlay.querySelectorAll(
            '.page-context-selection-manual-list input[type="checkbox"]'
        );
        checkboxes[2].checked = true;
        checkboxes[2].dispatchEvent(new Event('change', { bubbles: true }));
        overlay.querySelector('.page-context-selection-apply').click();

        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ mode: 'manual', unitIds: ['post-3'] }),
            expect.objectContaining({ mode: 'summary' })
        );
    });

    it('separates source range from conversation memory and warns for long sources', () => {
        const { controller, statusDiv } = createController();
        const onMemoryApply = vi.fn();
        controller.setPageContextSelectionCallbacks({ onMemoryApply });
        controller.setPageContextStatus('Long source', {
            adapter: 'chatgpt',
            requestContext: { provider: 'official' },
            sourceBudget: { isLong: true },
            conversationMemory: { mode: 'recent', recentTurns: 6 },
            sourceSelection: {
                current: { mode: 'recent', count: 10, roleMode: 'all' },
                units: Array.from({ length: 10 }, (_, index) => ({
                    id: `round-${index + 1}`,
                    index: index + 1,
                    preview: `Question ${index + 1}`,
                    messageCount: 2,
                    userMessageCount: 1,
                    characterCount: 7000,
                    assetCount: 0,
                })),
            },
        });

        expect(statusDiv.classList.contains('page-context-status-warning')).toBe(true);
        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');
        expect(overlay.querySelector('.page-context-selection-title').textContent).toBe(
            'pageContextSelectionTitle'
        );
        expect(overlay.querySelector('.conversation-memory-title').textContent).toBe(
            'conversationMemoryTitle'
        );
        expect(overlay.querySelector('.page-context-selection-summary').dataset.kind).toBe(
            'warning'
        );

        const mode = overlay.querySelector('.conversation-memory-mode');
        mode.value = 'summary';
        overlay.querySelector('.conversation-memory-recent-turns').value = '8';
        overlay.querySelector('.conversation-memory-apply').click();

        expect(onMemoryApply).toHaveBeenCalledWith({ mode: 'summary', recentTurns: 8 });
    });

    it('updates an open memory panel immediately when the provider route changes', () => {
        const { controller, statusDiv } = createController();
        const sourceSelection = {
            current: { mode: 'recent', count: 1, roleMode: 'all' },
            units: [
                {
                    id: 'round-1',
                    index: 1,
                    preview: 'Question 1',
                    messageCount: 2,
                    userMessageCount: 1,
                    characterCount: 120,
                    assetCount: 0,
                },
            ],
            snapshotKey: 'snapshot-1',
        };
        controller.setPageContextStatus('ChatGPT diagnostics', {
            adapter: 'chatgpt',
            requestContext: { provider: 'official', model: 'gemini-test' },
            sourceSelection,
            conversationMemory: {
                provider: 'official',
                effective: true,
                mode: 'summary',
                recentTurns: 10,
            },
        });

        statusDiv.click();
        const overlay = document.getElementById('page-context-diagnostics-overlay');
        const panel = overlay.querySelector('.conversation-memory-panel');
        const mode = overlay.querySelector('.conversation-memory-mode');
        const recentTurns = overlay.querySelector('.conversation-memory-recent-turns');
        const apply = overlay.querySelector('.conversation-memory-apply');

        expect(panel.dataset.provider).toBe('official');
        expect(mode.disabled).toBe(false);
        expect(recentTurns.disabled).toBe(false);
        expect(apply.disabled).toBe(false);

        const sourceMode = overlay.querySelector('.page-context-selection-mode');
        sourceMode.value = 'all';

        controller.setPageContextStatus('ChatGPT diagnostics', {
            adapter: 'chatgpt',
            requestContext: { provider: 'official', model: 'stale-model' },
            sourceSelection,
            conversationMemory: {
                provider: 'web',
                effective: false,
                mode: 'summary',
                recentTurns: 10,
            },
        });

        expect(overlay.hidden).toBe(false);
        expect(panel.dataset.provider).toBe('web');
        expect(panel.getAttribute('aria-disabled')).toBe('true');
        expect(mode.disabled).toBe(true);
        expect(recentTurns.disabled).toBe(true);
        expect(apply.disabled).toBe(true);
        expect(overlay.querySelector('.conversation-memory-provider-note').textContent).toBe(
            'conversationMemoryWebNote'
        );
        expect(overlay.querySelector('.conversation-memory-summary').textContent).toBe(
            'conversationMemoryWebStatus'
        );
        expect(sourceMode.value).toBe('all');

        controller.setPageContextStatus('ChatGPT diagnostics', {
            adapter: 'chatgpt',
            requestContext: { provider: 'openai', model: 'gpt-test' },
            sourceSelection,
            conversationMemory: {
                provider: 'openai',
                effective: true,
                mode: 'recent',
                recentTurns: 7,
            },
        });

        expect(panel.dataset.provider).toBe('openai');
        expect(panel.getAttribute('aria-disabled')).toBe('false');
        expect(mode.disabled).toBe(false);
        expect(mode.value).toBe('recent');
        expect(recentTurns.disabled).toBe(false);
        expect(recentTurns.value).toBe('7');
        expect(apply.disabled).toBe(false);
        expect(overlay.querySelector('.conversation-memory-summary').textContent).toBe(
            'conversationMemoryRecentStatus'
        );
        expect(overlay.querySelector('.page-context-diagnostics-content').textContent).toContain(
            'gpt-test'
        );
    });
});

describe('ChatController attachment feedback', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '<div id="attachment-feedback" hidden></div>';
    });

    it('shows degradation feedback below the prompt and clears it after the timeout', () => {
        try {
            const { controller } = createController();
            const feedback = document.getElementById('attachment-feedback');

            controller.showAttachmentFeedback('Ignored 1 image', {
                kind: 'warning',
                durationMs: 1000,
            });

            expect(feedback.hidden).toBe(false);
            expect(feedback.textContent).toBe('Ignored 1 image');
            expect(feedback.dataset.kind).toBe('warning');

            vi.advanceTimersByTime(1000);
            expect(feedback.hidden).toBe(true);
            expect(feedback.textContent).toBe('');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('ChatController footer spacing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.documentElement.style.removeProperty('--footer-height');
        document.body.innerHTML = '<div class="footer"></div>';
    });

    it('publishes the measured footer height for chat-history padding', () => {
        const footer = document.querySelector('.footer');
        footer.getBoundingClientRect = vi.fn(() => ({ height: 298.2 }));

        const { controller } = createController();
        controller.updateFooterOffset();

        expect(document.documentElement.style.getPropertyValue('--footer-height')).toBe('299px');
    });
});

describe('ChatController send enablement', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('marks empty send as is-empty while keeping the button clickable', () => {
        const sendBtn = document.createElement('button');
        const inputFn = document.createElement('textarea');
        const controller = new ChatController({
            historyDiv: document.createElement('div'),
            inputFn,
            sendBtn,
            statusDiv: document.createElement('div'),
        });

        // Empty state stays enabled so click can show feedback (is-empty / aria-disabled).
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        inputFn.value = 'hello';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        inputFn.value = '   ';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        controller.setHasAttachments(true);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        controller.setLoading(true);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('generating')).toBe(true);

        controller.setLoading(false);
        expect(sendBtn.classList.contains('generating')).toBe(false);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);

        controller.setHasAttachments(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');
        expect(sendBtn.disabled).toBe(false);
    });
});

describe('ChatController streaming scroll following', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            callback();
            return 1;
        });
    });

    it('keeps following the bottom while streamed content grows', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 600,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 600,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).toHaveBeenCalledWith({
            top: 1300,
            behavior: 'instant',
        });
    });

    it('stops following when the user scrolls away from the bottom', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 300,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 300,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('locks bottom following after even a slight upward wheel gesture', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 600,
        });
        controller.handleHistoryScroll();
        historyDiv.scrollTo.mockClear();

        historyDiv.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
        historyDiv.scrollTop = 599;
        controller.handleHistoryScroll();
        // A duplicate scroll event near the bottom must not unlock the user pause.
        controller.handleHistoryScroll();

        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 599,
        });
        controller.followStreamingContent();

        expect(controller.userPausedBottomFollowing).toBe(true);
        expect(controller.shouldFollowBottom).toBe(false);
        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('resumes following only after the user returns to the actual bottom', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 600,
        });
        controller.handleHistoryScroll();

        historyDiv.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
        historyDiv.scrollTop = 599;
        controller.handleHistoryScroll();
        expect(controller.userPausedBottomFollowing).toBe(true);

        historyDiv.scrollTop = 600;
        controller.handleHistoryScroll();

        expect(controller.userPausedBottomFollowing).toBe(false);
        expect(controller.shouldFollowBottom).toBe(true);
    });
});

describe('ChatController code block controls', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
        setRuntimeCodeBlockPreferences({ htmlView: 'source', wrapEnabled: false });
    });

    it('persists HTML preview as the new default without changing copy behavior', () => {
        const { controller, historyDiv } = createController();
        historyDiv.innerHTML = `
            <div class="code-block-wrapper" data-code-lang="html">
                <div class="code-header">
                    <button class="code-view-toggle-btn"></button>
                    <button class="code-wrap-toggle-btn"></button>
                    <button class="copy-code-btn"></button>
                </div>
                <pre><code>&lt;div&gt;Preview&lt;/div&gt;</code></pre>
            </div>
        `;

        historyDiv.querySelector('.code-view-toggle-btn').click();

        expect(controller.codeBlockPreferences.htmlView).toBe('render');
        expect(historyDiv.querySelector('iframe.live-artifact-frame')).not.toBeNull();
        expect(saveCodeBlockPreferencesToStorage).toHaveBeenCalledWith({
            htmlView: 'render',
            wrapEnabled: false,
        });
    });

    it('persists wrapping and applies it to existing code blocks', () => {
        const { controller, historyDiv } = createController();
        historyDiv.innerHTML = `
            <div class="code-block-wrapper" data-code-lang="plaintext">
                <div class="code-header">
                    <button class="code-wrap-toggle-btn"></button>
                    <button class="copy-code-btn"></button>
                </div>
                <pre><code>long line</code></pre>
            </div>
        `;

        historyDiv.querySelector('.code-wrap-toggle-btn').click();

        expect(controller.codeBlockPreferences.wrapEnabled).toBe(true);
        expect(historyDiv.querySelector('.code-block-wrapper').classList).toContain(
            'code-wrap-enabled'
        );
        expect(saveCodeBlockPreferencesToStorage).toHaveBeenCalledWith({
            htmlView: 'source',
            wrapEnabled: true,
        });
    });
});

describe('ChatController conversation outline navigation', () => {
    it('scrolls to the selected session message and pauses bottom following', () => {
        const { controller, historyDiv } = createController();
        const message = document.createElement('div');
        message.className = 'msg user';
        message.dataset.sessionMessageIndex = '4';
        Object.defineProperty(message, 'offsetTop', { value: 360 });
        historyDiv.appendChild(message);

        const result = controller.scrollToSessionMessage(4);

        expect(result).toBe(true);
        expect(controller.userPausedBottomFollowing).toBe(true);
        expect(controller.shouldFollowBottom).toBe(false);
        expect(historyDiv.scrollTo).toHaveBeenCalledWith({
            top: 340,
            behavior: 'smooth',
        });
    });
});
