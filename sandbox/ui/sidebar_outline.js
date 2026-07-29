import { t } from '../core/i18n.js';
import {
    buildConversationOutlineTurns,
    findActiveConversationTurn,
} from './conversation_outline.js';

export function setSidebarView(controller, view) {
    const nextView = view === 'outline' ? 'outline' : 'history';
    const showingOutline = nextView === 'outline';
    controller.activeSidebarView = nextView;

    if (showingOutline) {
        controller.closeSearch();
        controller.closeItemMenu();
    }

    controller.sidebar?.classList.toggle('showing-outline', showingOutline);
    if (controller.historyTabBtn) {
        controller.historyTabBtn.classList.toggle('active', !showingOutline);
        controller.historyTabBtn.setAttribute('aria-selected', String(!showingOutline));
    }
    if (controller.outlineTabBtn) {
        controller.outlineTabBtn.classList.toggle('active', showingOutline);
        controller.outlineTabBtn.setAttribute('aria-selected', String(showingOutline));
    }
    if (controller.listEl) controller.listEl.hidden = showingOutline;
    if (controller.conversationOutline) controller.conversationOutline.hidden = !showingOutline;

    if (showingOutline) syncActiveConversationTurn(controller);
}

export function renderConversationOutline(controller, session, renderState = {}) {
    controller.currentOutlineSession = session || null;
    controller.currentOutlineRenderState = renderState || {};
    if (!controller.conversationOutline) return;

    controller.outlineTurns = buildConversationOutlineTurns(session, {
        ...renderState,
        fallbackLabel: t('conversationOutlineUntitled'),
    });

    const fragment = document.createDocumentFragment();
    if (controller.outlineTurns.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'conversation-outline-empty';
        empty.textContent = t('conversationOutlineEmpty');
        fragment.appendChild(empty);
    } else {
        controller.outlineTurns.forEach((turn) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'conversation-outline-item';
            button.dataset.messageIndex = String(turn.messageIndex);
            button.title = turn.title;

            const number = document.createElement('span');
            number.className = 'conversation-outline-number';
            number.textContent = String(turn.number);

            const title = document.createElement('span');
            title.className = 'conversation-outline-title';
            title.textContent = turn.title;

            button.append(number, title);
            if (turn.isGenerating) {
                const generating = document.createElement('span');
                generating.className = 'conversation-outline-generating';
                generating.textContent = t('conversationOutlineGenerating');
                button.appendChild(generating);
            }
            fragment.appendChild(button);
        });
    }

    controller.conversationOutline.replaceChildren(fragment);
    syncActiveConversationTurn(controller);
}

export function handleConversationOutlineClick(controller, clickEvent) {
    const target = clickEvent.target;
    if (!(target instanceof Element)) return;
    const item = target.closest('.conversation-outline-item');
    if (!item || !controller.conversationOutline?.contains(item)) return;

    const messageIndex = Number.parseInt(item.dataset.messageIndex, 10);
    if (!Number.isInteger(messageIndex)) return;
    controller.callbacks.onNavigateTurn?.(messageIndex);
    setActiveConversationTurn(controller, messageIndex);
    if (!controller._isWideLayout()) controller.close();
}

export function scheduleActiveOutlineSync(controller) {
    if (controller.activeSidebarView !== 'outline') return;
    if (controller.outlineScrollFrame !== null) return;
    controller.outlineScrollFrame = window.requestAnimationFrame(() => {
        controller.outlineScrollFrame = null;
        syncActiveConversationTurn(controller);
    });
}

export function syncActiveConversationTurn(controller) {
    const active = findActiveConversationTurn(controller.outlineTurns, controller.chatHistory);
    setActiveConversationTurn(controller, active?.messageIndex ?? null);
}

export function setActiveConversationTurn(controller, messageIndex) {
    controller.activeOutlineMessageIndex = Number.isInteger(messageIndex) ? messageIndex : null;
    if (!controller.conversationOutline) return;

    controller.conversationOutline
        .querySelectorAll('.conversation-outline-item')
        .forEach((item) => {
            const isActive =
                controller.activeOutlineMessageIndex !== null &&
                Number.parseInt(item.dataset.messageIndex, 10) ===
                    controller.activeOutlineMessageIndex;
            item.classList.toggle('active', isActive);
            if (isActive) {
                item.setAttribute('aria-current', 'true');
                if (controller.activeSidebarView === 'outline') {
                    item.scrollIntoView?.({ block: 'nearest' });
                }
            } else {
                item.removeAttribute('aria-current');
            }
        });
}
