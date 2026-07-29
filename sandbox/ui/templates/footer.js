import { TemplateIcons } from './icons.js';

export const FooterTemplate = `
    <!-- FOOTER -->
    <div class="footer">
        <div id="status"></div>

        <div class="input-wrapper">
            <!-- Dynamic Image Preview Container -->
            <div id="image-preview" class="image-preview"></div>

            <div class="composer-textarea-shell">
                <textarea id="prompt" data-i18n-placeholder="askPlaceholder" rows="1"></textarea>
            </div>

            <div id="attachment-feedback" class="attachment-feedback" role="status" aria-live="polite" hidden></div>

            <div class="composer-actions">
                <div class="composer-actions-left">
                    <label id="upload-btn" tabindex="0" role="button" data-i18n-title="uploadImageTooltip" title="Upload File" aria-label="Upload File">
                        ${TemplateIcons.PAPERCLIP}
                        <input type="file" id="image-input" class="file-input-hidden" tabindex="-1" multiple accept="image/*, .pdf, .txt, .js, .py, .html, .css, .json, .csv, .md, .markdown">
                    </label>

                    <div class="tools-container">
                        <!-- Primary toggles: always visible, no horizontal scroll -->
                        <div class="tools-primary" id="tools-row">
                            <button id="page-context-btn" data-tool-id="page" class="tool-btn tool-toggle" data-i18n-title="pageContextTooltip" title="Toggle chat with page content" aria-pressed="false">
                                ${TemplateIcons.PAGE_CONTEXT}
                                <span data-i18n="pageContext">Page</span>
                            </button>
                            <button id="browser-control-btn" data-tool-id="control" class="tool-btn tool-toggle" data-i18n-title="browserControlTooltip" title="Allow model to control browser" aria-pressed="false">
                                ${TemplateIcons.BROWSER_CONTROL}
                                <span data-i18n="browserControl">Control</span>
                            </button>
                            <button id="live-artifacts-btn" data-tool-id="artifacts" class="tool-btn tool-toggle" data-i18n-title="liveArtifactsTooltip" title="Toggle Live Artifacts responses" aria-pressed="false">
                                ${TemplateIcons.ARTIFACTS}
                                <span data-i18n="liveArtifacts">Artifacts</span>
                            </button>
                            <div class="preset-dropdown composer-tool-wrapper" id="preset-dropdown" data-tool-id="presets">
                                <button id="preset-btn" class="tool-btn" data-i18n-title="systemPromptPresetsTooltip" title="System prompt presets" aria-haspopup="menu" aria-expanded="false" aria-controls="preset-menu">
                                    ${TemplateIcons.PROMPT_PRESET}
                                    <span id="preset-btn-label" data-i18n="systemPromptPresets">Presets</span>
                                    ${TemplateIcons.CHEVRON_DOWN}
                                </button>
                                <div id="preset-menu" class="tools-menu preset-menu" role="menu" hidden></div>
                            </div>
                        </div>

                        <!-- Secondary actions -->
                        <div class="tools-more-dropdown" id="tools-more-dropdown">
                            <button id="tools-more-btn" class="tool-btn" data-i18n-title="toolsMoreTooltip" title="More tools" aria-haspopup="menu" aria-expanded="false" aria-controls="tools-more-menu">
                                ${TemplateIcons.MORE_HORIZONTAL}
                                <span data-i18n="toolsMore">More</span>
                            </button>
                            <div id="tools-more-menu" class="tools-menu" role="menu" hidden>
                                <button id="quote-btn" data-tool-id="quote" class="tools-menu-item context-aware" role="menuitem" data-i18n-title="quoteTooltip" title="Quote selected text from page">
                                    ${TemplateIcons.QUOTE}
                                    <span data-i18n="quote">Quote</span>
                                </button>
                                <button id="screen-capture-btn" data-tool-id="screen" class="tools-menu-item" role="menuitem" data-i18n-title="screenCaptureTooltip" title="Capture another screen or app window">
                                    ${TemplateIcons.SCREEN_CAPTURE}
                                    <span data-i18n="screenCapture">Screen</span>
                                </button>
                                <button id="request-preview-btn" class="tools-menu-item" role="menuitem" data-i18n-title="requestPreviewTooltip" title="Preview the complete request before sending">
                                    ${TemplateIcons.CODE}
                                    <span data-i18n="requestPreviewMenu">Preview request</span>
                                </button>
                                <div id="toolbar-edit-divider" class="tools-menu-divider" aria-hidden="true"></div>
                                <button id="toolbar-edit-btn" class="tools-menu-item" role="menuitem" data-i18n-title="editToolbarTooltip" title="Edit toolbar">
                                    ${TemplateIcons.EDIT}
                                    <span data-i18n="editToolbar">Edit toolbar</span>
                                </button>
                            </div>
                        </div>

                        <div class="capture-dropdown composer-tool-wrapper" id="capture-dropdown" data-tool-id="capture">
                            <button id="capture-menu-btn" class="tool-btn" data-i18n-title="captureMenuTooltip" title="Capture area of the page" aria-haspopup="menu" aria-expanded="false" aria-controls="capture-menu">
                                ${TemplateIcons.SNIP}
                                <span data-i18n="captureMenu">Capture</span>
                                ${TemplateIcons.CHEVRON_DOWN}
                            </button>
                            <div id="capture-menu" class="tools-menu capture-menu" role="menu" hidden>
                                <button id="ocr-btn" data-capture-action-id="ocr" class="tools-menu-item" role="menuitem" data-i18n-title="ocrTooltip" title="Capture area and extract text">
                                    ${TemplateIcons.OCR}
                                    <span data-i18n="ocrLabel">Extract text (OCR)</span>
                                </button>
                                <button id="screenshot-translate-btn" data-capture-action-id="screenshot_translate" class="tools-menu-item" role="menuitem" data-i18n-title="screenshotTranslateTooltip" title="Capture area and translate text">
                                    ${TemplateIcons.TRANSLATE}
                                    <span data-i18n="screenshotTranslateLabel">Translate screenshot</span>
                                </button>
                                <button id="snip-btn" data-capture-action-id="snip" class="tools-menu-item" role="menuitem" data-i18n-title="snipTooltip" title="Capture area to input">
                                    ${TemplateIcons.CAPTURE_IMAGE}
                                    <span data-i18n="snipLabel">Capture as image</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="composer-actions-right">
                    <button id="send" type="button" data-i18n-title="sendMessageTooltip" title="Send message" class="is-empty" aria-disabled="true">
                        ${TemplateIcons.SEND}
                    </button>
                </div>
            </div>
        </div>
    </div>
`;
