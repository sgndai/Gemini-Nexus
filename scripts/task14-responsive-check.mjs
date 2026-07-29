import assert from 'node:assert/strict';

class FakeClassList {
    constructor(values = []) {
        this.values = new Set(values);
    }

    contains(value) {
        return this.values.has(value);
    }

    toggle(value, force) {
        const enabled = force === undefined ? !this.values.has(value) : Boolean(force);
        if (enabled) this.values.add(value);
        else this.values.delete(value);
        return enabled;
    }
}

class FakeElement {
    constructor(tagName, { id = '', toolId = '', classes = [] } = {}) {
        this.tagName = tagName.toUpperCase();
        this.id = id;
        this.dataset = {};
        if (toolId) this.dataset.toolId = toolId;
        this.classList = new FakeClassList(classes);
        this.children = [];
        this.parentNode = null;
        this.attributes = new Map();
        this.hidden = false;
        this.textContent = '';
        this.title = '';
        this.clientWidth = 0;
        this._rectWidth = 0;
    }

    appendChild(child) {
        child.parentNode?.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    append(...children) {
        children.forEach((child) => this.appendChild(child));
    }

    insertBefore(child, anchor) {
        child.parentNode?.removeChild(child);
        const index = this.children.indexOf(anchor);
        child.parentNode = this;
        if (index < 0) this.children.push(child);
        else this.children.splice(index, 0, child);
        return child;
    }

    removeChild(child) {
        const index = this.children.indexOf(child);
        if (index >= 0) this.children.splice(index, 1);
        child.parentNode = null;
    }

    replaceChildren(...children) {
        this.children.forEach((child) => {
            child.parentNode = null;
        });
        this.children = [];
        this.append(...children);
    }

    querySelector(selector) {
        if (selector === ':scope > button') {
            return this.children.find((child) => child.tagName === 'BUTTON') || null;
        }
        return null;
    }

    closest(selector) {
        if (selector === '.tools-container' && this.classList.contains('tools-container')) {
            return this;
        }
        return this.parentNode?.closest(selector) || null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    addEventListener() {}

    getBoundingClientRect() {
        return { width: this._rectWidth, top: 0, bottom: 0, left: 0 };
    }
}

const elements = [];
const byId = new Map();
function create(tagName, options = {}) {
    const element = new FakeElement(tagName, options);
    elements.push(element);
    if (element.id) byId.set(element.id, element);
    return element;
}

const toolsContainer = create('div', { classes: ['tools-container'] });
const primary = create('div', { id: 'tools-row', classes: ['tools-primary'] });
const moreDropdown = create('div', { id: 'tools-more-dropdown', classes: ['tools-more-dropdown'] });
const moreTrigger = create('button', { id: 'tools-more-btn' });
const moreMenu = create('div', { id: 'tools-more-menu' });
const requestPreview = create('button', { id: 'request-preview-btn' });
const editDivider = create('div', { id: 'toolbar-edit-divider' });
const editButton = create('button', { id: 'toolbar-edit-btn' });

toolsContainer.append(primary, moreDropdown);
moreDropdown.append(moreTrigger, moreMenu);
moreMenu.append(requestPreview, editDivider, editButton);

function addButton(id, toolId) {
    const button = create('button', { id, toolId });
    primary.appendChild(button);
    return button;
}

addButton('page-context-btn', 'page');
addButton('browser-control-btn', 'control');
addButton('live-artifacts-btn', 'artifacts');

const presetWrapper = create('div', {
    id: 'preset-dropdown',
    toolId: 'presets',
    classes: ['composer-tool-wrapper'],
});
const presetTrigger = create('button', { id: 'preset-btn' });
const presetLabel = create('span', { id: 'preset-btn-label' });
const presetMenu = create('div', { id: 'preset-menu' });
presetTrigger.appendChild(presetLabel);
presetWrapper.append(presetTrigger, presetMenu);
primary.appendChild(presetWrapper);

const captureWrapper = create('div', {
    id: 'capture-dropdown',
    toolId: 'capture',
    classes: ['composer-tool-wrapper'],
});
const captureTrigger = create('button', { id: 'capture-menu-btn' });
captureWrapper.appendChild(captureTrigger);
primary.appendChild(captureWrapper);

const quote = create('button', { id: 'quote-btn', toolId: 'quote' });
const screen = create('button', { id: 'screen-capture-btn', toolId: 'screen' });
moreMenu.insertBefore(quote, requestPreview);
moreMenu.insertBefore(screen, requestPreview);

Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en-US' },
});
globalThis.document = {
    documentElement: { lang: 'en' },
    querySelectorAll(selector) {
        return selector === '[data-tool-id]'
            ? elements.filter((element) => element.dataset.toolId)
            : [];
    },
    getElementById(id) {
        return byId.get(id) || null;
    },
    createElement(tagName) {
        return create(tagName);
    },
    addEventListener() {},
};
globalThis.window = {
    innerWidth: 800,
    addEventListener() {},
    requestAnimationFrame() {
        return 1;
    },
    cancelAnimationFrame() {},
};
globalThis.requestAnimationFrame = window.requestAnimationFrame;
globalThis.cancelAnimationFrame = window.cancelAnimationFrame;
globalThis.ResizeObserver = class {
    observe() {}
};

const { ComposerToolsController } = await import('../sandbox/ui/composer_tools.js');
const controller = new ComposerToolsController({}, {});

const widths = {
    page: 60,
    control: 70,
    artifacts: 70,
    presets: 110,
    capture: 80,
};
let primaryWidth = 210;
let containerWidth = 260;
primary.clientWidth = primaryWidth;
toolsContainer._rectWidth = containerWidth;
Object.defineProperty(primary, 'scrollWidth', {
    get() {
        return primary.children.reduce(
            (total, node) => total + (widths[node.dataset.toolId] || 0),
            0
        );
    },
});

controller.refreshResponsiveLayout(true);
assert.deepEqual([...controller.responsiveOverflow], ['capture', 'artifacts', 'presets']);
assert.equal(byId.get('page-context-btn').dataset.placement, 'primary');
assert.equal(byId.get('browser-control-btn').dataset.placement, 'primary');
assert.equal(captureWrapper.dataset.placement, 'more');
assert.ok(primary.scrollWidth <= primaryWidth);

primaryWidth = 510;
containerWidth = 560;
primary.clientWidth = primaryWidth;
toolsContainer._rectWidth = containerWidth;
controller.refreshResponsiveLayout(true);
assert.equal(controller.responsiveOverflow.size, 0);
assert.equal(captureWrapper.dataset.placement, 'primary');
assert.equal(byId.get('live-artifacts-btn').dataset.placement, 'primary');

primaryWidth = 210;
containerWidth = 260;
primary.clientWidth = primaryWidth;
toolsContainer._rectWidth = containerWidth;
controller.presets = [{ id: 'active', name: 'Long active preset', content: 'Prompt' }];
controller.selectedPresetId = 'active';
controller.refreshResponsiveLayout(true);
assert.equal(presetWrapper.dataset.placement, 'primary');
assert.equal(byId.get('browser-control-btn').dataset.placement, 'more');
assert.equal(presetLabel.textContent, 'Long active preset');

primaryWidth = 650;
containerWidth = 700;
primary.clientWidth = primaryWidth;
toolsContainer._rectWidth = containerWidth;
controller.setLayout({
    version: 1,
    primary: ['page', 'artifacts'],
    more: ['control', 'presets', 'capture', 'quote', 'screen'],
});
controller.refreshResponsiveLayout(true);
assert.equal(byId.get('browser-control-btn').dataset.placement, 'more');
assert.equal(presetWrapper.dataset.placement, 'more');
assert.equal(byId.get('live-artifacts-btn').dataset.placement, 'primary');

console.log('PASS Task 14 responsive runtime checks: 16 assertions');
