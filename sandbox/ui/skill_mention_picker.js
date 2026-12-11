import { t } from '../core/i18n.js';
import { getEnabledWebSkills } from '../../shared/skills/references.js';

export class SkillMentionPicker {
    constructor(input, menu, getSkills = () => [], getSkillsState = () => 'unavailable') {
        this.input = input;
        this.menu = menu;
        this.getSkills = getSkills;
        this.getSkillsState = getSkillsState;
        this.matches = [];
        this.activeIndex = 0;
        this.token = null;
        this.isOpen = false;
        if (!input || !menu) return;

        this.handleInput = () => this.refresh();
        this.handleKeydown = (event) => this.onKeydown(event);
        this.handlePointerDown = (event) => {
            if (!this.menu.contains(event.target) && event.target !== this.input) this.close();
        };
        this.reposition = () => {
            if (this.isOpen) this.positionMenu();
        };

        input.addEventListener('input', this.handleInput);
        input.addEventListener('click', this.handleInput);
        input.addEventListener('keyup', this.handleInput);
        input.addEventListener('keydown', this.handleKeydown, true);
        document.addEventListener('pointerdown', this.handlePointerDown);
        window.addEventListener('resize', this.reposition);
        window.addEventListener('scroll', this.reposition, true);
    }

    getMentionToken() {
        if (this.input.selectionStart !== this.input.selectionEnd) return null;
        const cursor = this.input.selectionStart;
        const beforeCursor = this.input.value.slice(0, cursor);
        const match = beforeCursor.match(/(?:^|[\s([{])@([a-z0-9._-]*)$/i);
        if (!match) return null;
        return {
            start: cursor - match[1].length - 1,
            end: cursor,
            query: match[1].toLowerCase(),
        };
    }

    refresh() {
        const token = this.getMentionToken();
        if (!token) {
            this.close();
            return;
        }
        this.token = token;
        this.matches = getEnabledWebSkills(this.getSkills(), this.getSkillsState())
            .filter((skill) => skill.name.toLowerCase().includes(token.query))
            .slice(0, 12);
        this.activeIndex = 0;
        this.render();
    }

    render() {
        this.menu.replaceChildren();
        if (this.getSkillsState() !== 'ready') {
            this.addNote(t('skillMentionNotReady'));
        } else if (this.matches.length === 0) {
            this.addNote(t('skillMentionNoMatches'));
        } else {
            this.matches.forEach((skill, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'tools-menu-item';
                button.setAttribute('role', 'option');
                button.setAttribute('aria-selected', String(index === this.activeIndex));
                button.title = skill.description || skill.name;
                const label = document.createElement('span');
                label.textContent = skill.description
                    ? `${skill.name} — ${skill.description}`
                    : skill.name;
                button.appendChild(label);
                button.addEventListener('pointerdown', (event) => event.preventDefault());
                button.addEventListener('click', () => this.select(skill));
                this.menu.appendChild(button);
            });
        }

        this.menu.hidden = false;
        this.menu.classList.add('visible');
        this.isOpen = true;
        this.input.setAttribute('aria-expanded', 'true');
        this.input.setAttribute('aria-controls', this.menu.id);
        this.positionMenu();
    }

    addNote(message) {
        const note = document.createElement('div');
        note.className = 'tools-menu-item';
        note.setAttribute('role', 'note');
        note.textContent = message;
        this.menu.appendChild(note);
    }

    positionMenu() {
        const rect = this.input.getBoundingClientRect();
        const height = Math.min(240, Math.max(48, this.menu.scrollHeight || 240));
        const roomAbove = rect.top;
        const top =
            roomAbove >= height + 8
                ? rect.top - height - 8
                : Math.min(window.innerHeight - height - 8, rect.bottom + 8);
        this.menu.style.position = 'fixed';
        this.menu.style.left = `${Math.max(8, rect.left)}px`;
        this.menu.style.width = `${Math.max(180, Math.min(rect.width, window.innerWidth - 16))}px`;
        this.menu.style.maxWidth = 'calc(100vw - 16px)';
        this.menu.style.maxHeight = '240px';
        this.menu.style.overflowY = 'auto';
        this.menu.style.top = `${Math.max(8, top)}px`;
        this.menu.style.zIndex = '10000';
    }

    onKeydown(event) {
        if (!this.isOpen) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.close();
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (this.matches.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            this.activeIndex = (this.activeIndex + step + this.matches.length) % this.matches.length;
            this.menu.querySelectorAll('[role="option"]').forEach((option, index) => {
                option.setAttribute('aria-selected', String(index === this.activeIndex));
            });
            return;
        }
        if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            this.matches.length > 0
        ) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            this.select(this.matches[this.activeIndex]);
        }
    }

    select(skill) {
        if (!skill || !this.token) return;
        const { start, end } = this.token;
        const insertion = `@${skill.name} `;
        this.input.value =
            this.input.value.slice(0, start) + insertion + this.input.value.slice(end);
        const cursor = start + insertion.length;
        this.input.setSelectionRange(cursor, cursor);
        this.input.dispatchEvent(new Event('input', { bubbles: true }));
        this.input.focus();
        this.close();
    }

    close() {
        if (!this.menu) return;
        this.menu.hidden = true;
        this.menu.classList.remove('visible');
        this.menu.replaceChildren();
        this.isOpen = false;
        this.token = null;
        this.input?.setAttribute('aria-expanded', 'false');
    }
}
