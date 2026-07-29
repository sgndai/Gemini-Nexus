import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

const readCss = (file) => readFile(new URL(`./${file}`, import.meta.url), 'utf8');

describe('input layout styles', () => {
    it('keeps the wide composer inset from the sidebar edge like AMC', async () => {
        const inputCss = await readCss('input.css');
        const baseCss = await readCss('base.css');

        expect(baseCss).toMatch(/--sidebar-width:\s*16\.2rem/);
        expect(baseCss).toMatch(/--sidebar-collapsed-width:\s*52\.2px/);
        expect(baseCss).not.toMatch(/--composer-max-width/);

        expect(inputCss).toMatch(/\.footer\s*{[^}]*box-sizing:\s*border-box/s);
        expect(inputCss).toMatch(
            /body\.layout-wide\s+\.footer\s*{[^}]*padding-left:\s*calc\(var\(--sidebar-width\) \+ var\(--layout-gutter\)\)/s
        );
        expect(inputCss).toMatch(
            /body\.layout-wide\.sidebar-collapsed\s+\.footer\s*{[^}]*padding-left:\s*calc\(var\(--sidebar-collapsed-width\) \+ var\(--layout-gutter-tight\)\)/s
        );
        expect(inputCss).not.toContain('body.layout-wide .footer {\n    padding-left: 16.2rem;');
    });

    it('keeps the composer close to AMC with a single dense rounded shell', async () => {
        const inputCss = await readCss('input.css');
        const attachmentsCss = await readCss('input_attachments.css');

        expect(inputCss).toMatch(/\.input-wrapper\s*{[^}]*width:\s*100%[^}]*max-width:\s*none/s);
        expect(inputCss).toMatch(/#status\s*{[^}]*width:\s*100%/s);
        expect(inputCss).toMatch(
            /\.input-wrapper\s*{[^}]*border:\s*1px solid var\(--border-color\)/s
        );
        expect(inputCss).toMatch(/\.input-wrapper\s*{[^}]*border-radius:\s*var\(--radius-xl\)/s);
        expect(inputCss).toMatch(/\.input-wrapper\s*{[^}]*background:\s*var\(--bg-input\)/s);
        expect(inputCss).toMatch(/\.composer-actions\s*{[^}]*justify-content:\s*space-between/s);
        expect(inputCss).toMatch(/\.composer-textarea-shell\s*{[^}]*cursor:\s*text/s);
        expect(inputCss).toMatch(/#prompt\s*{[^}]*min-height:\s*26px/s);
        expect(inputCss).toMatch(/#upload-btn,\s*#send\s*{[^}]*width:\s*40px/s);
        expect(inputCss).not.toContain('.input-row');

        expect(attachmentsCss).toMatch(/\.image-preview\s*{[^}]*padding:\s*0 4px 8px/s);
        expect(attachmentsCss).toMatch(/\.preview-item\s*{[^}]*width:\s*64px/s);
        // Remove control is always discoverable on touch; fine pointers can fade on hover.
        expect(attachmentsCss).toMatch(/\.preview-remove-btn\s*{[^}]*opacity:\s*0\.92/s);
        expect(attachmentsCss).toMatch(
            /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)[\s\S]*\.preview-remove-btn\s*{[^}]*opacity:\s*0/s
        );
    });

    it('uses primary toggles + menus instead of a horizontal scroll shell', async () => {
        const inputCss = await readCss('input.css');

        expect(inputCss).toMatch(/\.tools-primary\s*{/s);
        expect(inputCss).toMatch(/\.tool-btn\.tool-toggle\.active/s);
        expect(inputCss).toMatch(/\.tools-menu\s*{/s);
        expect(inputCss).toMatch(/body:not\(\.has-page-context\)\s+\.context-aware/s);
        expect(inputCss).not.toMatch(/\.tools-scroll-shell\s*{/s);
        expect(inputCss).toMatch(/\.capture-dropdown\s*{[^}]*flex-shrink:\s*0/s);
        expect(inputCss).toMatch(/\.tools-primary\s*{[^}]*overflow:\s*clip/s);
        expect(inputCss).toMatch(/\.composer-actions-left\s*{[^}]*max-width:\s*100%/s);
        expect(inputCss).toMatch(
            /#preset-dropdown\[data-placement='primary'\]\s*{[^}]*max-width:\s*clamp\(72px, 30cqw, 220px\)/s
        );
        expect(inputCss).toMatch(
            /#preset-btn-label\s*{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s
        );
        expect(inputCss).toMatch(
            /#upload-btn,\s*#send\s*{[^}]*min-width:\s*40px[^}]*min-height:\s*40px/s
        );
        expect(inputCss).toMatch(
            /@container\s*\(max-width:\s*360px\)[\s\S]*#tools-more-btn\s*{[^}]*width:\s*32px/s
        );
    });

    it('uses an opaque, independently scrolling diagnostics modal with a full-screen narrow layout', async () => {
        const inputCss = await readCss('input.css');

        expect(inputCss).toMatch(
            /\.page-context-diagnostics-dialog\s*{[^}]*background:\s*var\(--bg-modal\)/s
        );
        expect(inputCss).toMatch(
            /\.page-context-diagnostics-body\s*{[^}]*min-height:\s*0[^}]*overflow:\s*auto/s
        );
        expect(inputCss).toMatch(
            /\.page-context-diagnostics-header,\s*\.page-context-diagnostics-actions\s*{[^}]*flex:\s*0 0 auto/s
        );
        expect(inputCss).toMatch(
            /@media\s*\(max-width:\s*560px\)[\s\S]*\.page-context-diagnostics-dialog\s*{[^}]*height:\s*100dvh[^}]*border-radius:\s*0/s
        );
    });

    it('masks the browser-control cursor icon with currentColor and focuses tools', async () => {
        const inputCss = await readCss('input.css');

        expect(inputCss).toMatch(
            /\.tool-btn\s+\.tool-icon-browser-control\s*,\s*\.tool-disclosure-icon\s+\.tool-icon-browser-control\s*{[^}]*mask-image:\s*url\(['"]?\.\.\/assets\/cursors\/cursor-chat\.png['"]?\)/s
        );
        expect(inputCss).toMatch(
            /\.tool-btn\s+\.tool-icon-browser-control\s*,\s*\.tool-disclosure-icon\s+\.tool-icon-browser-control\s*{[^}]*background-color:\s*currentColor/s
        );
        expect(inputCss).not.toMatch(/filter:\s*brightness\(0\)/);
        expect(inputCss).toMatch(/\.tool-btn:focus-visible\s*{/s);
        // Narrow sidepanel hides text labels only — not the mask-based icon span.
        expect(inputCss).toMatch(
            /@media\s*\(max-width:\s*600px\)[\s\S]*\.tools-primary\s+\.tool-btn\s+span:not\(\.tool-icon-img\)/s
        );
        expect(inputCss).not.toMatch(
            /@media\s*\(max-width:\s*600px\)[\s\S]*\.tools-primary\s+\.tool-btn\s+span\s*,/s
        );
    });
});
