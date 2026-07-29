// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerToolsController } from './composer_tools.js';

vi.mock('../core/i18n.js', () => ({ t: (key) => key }));

function installComposerDom() {
    document.body.innerHTML = `
        <div class="tools-container">
            <div class="tools-primary" id="tools-row">
                <button data-tool-id="page" id="page-context-btn"><svg></svg><span>Page</span></button>
                <button data-tool-id="control" id="browser-control-btn"><span class="tool-icon-img tool-icon-browser-control"></span><span>Control</span></button>
                <button data-tool-id="artifacts" id="live-artifacts-btn"><svg></svg><span>Artifacts</span></button>
                <div class="composer-tool-wrapper" data-tool-id="presets" id="preset-dropdown">
                    <button id="preset-btn" aria-expanded="false"><svg></svg><span id="preset-btn-label">Presets</span></button>
                    <div id="preset-menu" hidden></div>
                </div>
                <div class="composer-tool-wrapper" data-tool-id="capture" id="capture-dropdown">
                    <button id="capture-menu-btn" aria-expanded="false"><svg></svg><span>Capture</span></button>
                    <div id="capture-menu" hidden>
                        <button id="ocr-btn" data-capture-action-id="ocr"><svg></svg><span>OCR</span></button>
                        <button id="screenshot-translate-btn" data-capture-action-id="screenshot_translate"><svg></svg><span>Translate</span></button>
                        <button id="snip-btn" data-capture-action-id="snip"><svg></svg><span>Snip</span></button>
                    </div>
                </div>
            </div>
            <div class="tools-more-dropdown" id="tools-more-dropdown">
                <button id="tools-more-btn" aria-expanded="false"></button>
                <div id="tools-more-menu" hidden>
                    <button data-tool-id="quote" id="quote-btn"><svg></svg><span>Quote</span></button>
                    <button data-tool-id="screen" id="screen-capture-btn"><svg></svg><span>Screen</span></button>
                    <button id="request-preview-btn">Preview</button>
                    <div id="toolbar-edit-divider"></div>
                    <button id="toolbar-edit-btn">Edit</button>
                </div>
            </div>
        </div>`;
}

function installMeasurements(controller) {
    let containerWidth = 260;
    let primaryWidth = 210;
    const widths = { page: 60, control: 70, artifacts: 70, presets: 110, capture: 80 };
    controller.toolsContainer.getBoundingClientRect = () => ({ width: containerWidth });
    Object.defineProperty(controller.primary, 'clientWidth', {
        configurable: true,
        get: () => primaryWidth,
    });
    Object.defineProperty(controller.primary, 'scrollWidth', {
        configurable: true,
        get: () =>
            [...controller.primary.children].reduce(
                (total, node) => total + (widths[node.dataset.toolId] || 0),
                0
            ),
    });
    return {
        setWidths(a, b) {
            containerWidth = a;
            primaryWidth = b;
        },
    };
}

function pressEscape() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

describe('ComposerToolsController', () => {
    beforeEach(() => {
        installComposerDom();
        globalThis.ResizeObserver = class {
            observe() {}
        };
        window.requestAnimationFrame = vi.fn((callback) => {
            callback();
            return 1;
        });
        window.cancelAnimationFrame = vi.fn();
    });

    it('moves low-priority tools into More and restores them when width returns', () => {
        const controller = new ComposerToolsController({}, {});
        const measurements = installMeasurements(controller);
        controller.refreshResponsiveLayout(true);
        expect(controller.responsiveOverflow).toEqual(new Set(['capture', 'artifacts', 'presets']));
        expect(document.getElementById('capture-dropdown').dataset.placement).toBe('more');
        measurements.setWidths(560, 510);
        controller.refreshResponsiveLayout(true);
        expect(controller.responsiveOverflow.size).toBe(0);
        expect(document.getElementById('capture-dropdown').dataset.placement).toBe('primary');
    });

    it('keeps an active preset ahead of Control when only one preferred tool fits', () => {
        const controller = new ComposerToolsController({}, {});
        installMeasurements(controller);
        controller.presets = [{ id: 'active', name: 'Long active preset', content: 'Prompt' }];
        controller.selectedPresetId = 'active';
        controller.refreshResponsiveLayout(true);
        expect(document.getElementById('preset-dropdown').dataset.placement).toBe('primary');
        expect(document.getElementById('browser-control-btn').dataset.placement).toBe('more');
    });

    it('keeps More open while a nested preset menu is used and closes Escape by level', () => {
        const controller = new ComposerToolsController({}, {});
        controller.setLayout({
            version: 1,
            primary: ['page', 'control', 'artifacts'],
            more: ['presets', 'capture', 'quote', 'screen'],
        });
        document.getElementById('tools-more-btn').click();
        document.getElementById('preset-btn').click();
        expect(controller.isMenuOpen('more')).toBe(true);
        expect(controller.isMenuOpen('presets')).toBe(true);
        document
            .getElementById('preset-menu')
            .dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(controller.isMenuOpen('more')).toBe(true);
        pressEscape();
        expect(controller.isMenuOpen('presets')).toBe(false);
        expect(controller.isMenuOpen('more')).toBe(true);
        pressEscape();
        expect(controller.isMenuOpen('more')).toBe(false);
    });

    it('opens Capture as a nested menu and applies child configuration', () => {
        const controller = new ComposerToolsController({}, {});
        controller.setLayout({
            version: 1,
            primary: ['page', 'control'],
            more: ['capture', 'artifacts', 'presets', 'quote', 'screen'],
            captureActionOrder: ['snip', 'ocr', 'screenshot_translate'],
            captureActions: ['snip', 'ocr'],
        });
        document.getElementById('tools-more-btn').click();
        document.getElementById('capture-menu-btn').click();
        expect(controller.isMenuOpen('more')).toBe(true);
        expect(controller.isMenuOpen('capture')).toBe(true);
        expect(document.getElementById('capture-menu').firstElementChild.id).toBe('snip-btn');
        expect(document.getElementById('screenshot-translate-btn').hidden).toBe(true);
    });

    it('renders the Capture group and configurable child actions in the editor', () => {
        const saveComposerToolLayout = vi.fn();
        const controller = new ComposerToolsController({ saveComposerToolLayout }, {});
        controller.openToolbarEditor();
        const group = document.querySelector('.composer-tool-group-item[data-tool-id="capture"]');
        expect(group).not.toBeNull();
        expect(group.querySelectorAll('.composer-tool-child-row')).toHaveLength(3);
        expect(
            document.querySelector(
                '.composer-tool-drag-item[data-tool-id="control"] .tool-icon-browser-control'
            )
        ).not.toBeNull();
        group.querySelector('[data-capture-action-id="screenshot_translate"] input').click();
        document.querySelector('[data-action="save"]').click();
        const saved = saveComposerToolLayout.mock.calls[0][0];
        expect(saved.primary).toContain('capture');
        expect(saved.captureActions).toEqual(['ocr', 'snip']);
    });
});
