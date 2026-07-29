import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    COMPOSER_CAPTURE_ACTION_IDS,
    COMPOSER_TOOL_DEFINITIONS,
    getComposerCaptureActionState,
    normalizeComposerToolLayout,
} from '../shared/settings/composer_tools.js';
import { calculateComposerMenuPosition } from '../sandbox/ui/composer_menu.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFile(path.join(root, file), 'utf8');
let assertions = 0;
const check = (condition, message) => {
    assert.ok(condition, message);
    assertions += 1;
};

const normalized = normalizeComposerToolLayout({
    primary: ['page', 'capture'],
    more: ['control', 'presets'],
    captureActionOrder: ['snip', 'ocr'],
    captureActions: ['snip'],
});
check(normalized.primary.includes('capture'), 'Capture group remains a top-level movable tool');
check(
    normalized.captureActionOrder.join(',') === 'snip,ocr,screenshot_translate',
    'Capture order is complete'
);
check(normalized.captureActions.join(',') === 'snip', 'Disabled capture actions remain disabled');
check(
    getComposerCaptureActionState(null).enabled.length === 3,
    'Legacy layouts enable all capture actions'
);
check(
    COMPOSER_TOOL_DEFINITIONS.find((tool) => tool.id === 'capture')?.children.length === 3,
    'Registry exposes capture children'
);
check(COMPOSER_CAPTURE_ACTION_IDS.length === 3, 'Registry contains three capture actions');

const right = calculateComposerMenuPosition({
    triggerRect: { top: 80, bottom: 112, left: 100, right: 260 },
    menuWidth: 180,
    menuHeight: 220,
    viewportWidth: 720,
    viewportHeight: 640,
    nested: true,
});
check(right.horizontal === 'right', 'Nested menu opens right when space allows');
const left = calculateComposerMenuPosition({
    triggerRect: { top: 420, bottom: 452, left: 520, right: 680 },
    menuWidth: 200,
    menuHeight: 260,
    viewportWidth: 700,
    viewportHeight: 600,
    nested: true,
});
check(left.horizontal === 'left', 'Nested menu flips left at viewport edge');
check(left.top >= 8 && left.top <= 332, 'Nested menu remains vertically clamped');

const [controller, footer, toolEvents, inputEvents, css, translations] = await Promise.all([
    read('sandbox/ui/composer_tools.js'),
    read('sandbox/ui/templates/footer.js'),
    read('sandbox/boot/tool_button_events.js'),
    read('sandbox/boot/input_events.js'),
    read('css/input.css'),
    read('sandbox/core/translations.js'),
]);
check(controller.includes('this.lastOpenedSubmenu'), 'Controller tracks submenu depth');
check(controller.includes("this.closeMenu('more')"), 'Controller closes parent menu explicitly');
check(
    controller.includes('nested: this.isNestedMenu(name)'),
    'Controller positions nested menus through shared utility'
);
check(controller.includes('composer-tool-group-children'), 'Editor renders grouped child actions');
check(controller.includes('draft.captureActions'), 'Editor persists capture action visibility');
check(controller.includes('draft.captureActionOrder'), 'Editor persists capture action order');
check(controller.includes('cloneToolIcon'), 'Editor reuses the live tool icon');
check(
    toolEvents.includes("closeAfterAction('capture')"),
    'Capture actions close their menu chain after execution'
);
check(!toolEvents.includes('function toggleMenu'), 'Legacy duplicate menu controller was removed');
check(footer.includes('data-capture-action-id="ocr"'), 'Footer registers OCR child action');
check(
    footer.includes('data-capture-action-id="screenshot_translate"'),
    'Footer registers translation child action'
);
check(
    footer.includes('data-capture-action-id="snip"'),
    'Footer registers image question child action'
);
check(
    inputEvents.includes("'#preset-menu:not([hidden])'"),
    'Preset submenu consumes Escape before generation cancellation'
);
check(
    css.includes('.tools-menu-item .tool-icon-browser-control'),
    'Control icon is visible in More'
);
check(css.includes(".tools-menu[data-nested='true']"), 'Nested menus have explicit stacking');
check(
    translations.includes("captureSubactions: '截图子动作'"),
    'Chinese group relation label exists'
);
check(translations.includes("toolGroup: '工具组'"), 'Chinese group badge exists');

console.log(`Task 15 composer menu checks passed: ${assertions}`);
