import { sendToBackground } from '../../shared/messaging/index.js';
import { t } from '../core/i18n.js';
import { bindComposerTools } from '../ui/composer_tools.js';

function bindCaptureButton(buttonId, app, ui, composerTools, mode, getStatusText) {
    const button = document.getElementById(buttonId);
    if (!button) return;
    button.addEventListener('click', () => {
        app.setCaptureMode(mode);
        sendToBackground({ action: 'INITIATE_CAPTURE', mode, source: 'sidepanel' });
        ui.updateStatus(getStatusText());
        composerTools.closeAfterAction('capture');
    });
}

export function bindToolButtonEvents(app, ui) {
    const composerTools = bindComposerTools(app, ui);

    const browserControlBtn = document.getElementById('browser-control-btn');
    browserControlBtn?.addEventListener('click', () => {
        app.toggleBrowserControl();
        composerTools.closeAfterAction();
        ui.inputFn?.focus();
    });

    const liveArtifactsBtn = document.getElementById('live-artifacts-btn');
    liveArtifactsBtn?.addEventListener('click', () => {
        app.toggleLiveArtifacts();
        composerTools.closeAfterAction();
        ui.inputFn?.focus();
    });

    const quoteBtn = document.getElementById('quote-btn');
    quoteBtn?.addEventListener('click', () => {
        sendToBackground({ action: 'GET_ACTIVE_SELECTION' });
        composerTools.closeAfterAction();
        ui.inputFn?.focus();
    });

    bindCaptureButton('ocr-btn', app, ui, composerTools, 'ocr', () => t('selectOcr'));
    bindCaptureButton(
        'screenshot-translate-btn',
        app,
        ui,
        composerTools,
        'screenshot_translate',
        () => t('selectTranslate')
    );

    const screenCaptureBtn = document.getElementById('screen-capture-btn');
    screenCaptureBtn?.addEventListener('click', () => {
        app.setCaptureMode('screen_capture');
        window.parent.postMessage({ action: 'REQUEST_SCREEN_CAPTURE' }, '*');
        ui.updateStatus(t('selectScreenCapture'));
        composerTools.closeAfterAction();
    });

    bindCaptureButton('snip-btn', app, ui, composerTools, 'snip', () => t('selectSnip'));

    const contextBtn = document.getElementById('page-context-btn');
    contextBtn?.addEventListener('click', () => {
        const reopened =
            app.pageContextActive === true && ui.openPageContextDiagnostics?.() === true;
        if (!reopened) app.togglePageContext();
        composerTools.closeAfterAction();
        if (!reopened) ui.inputFn?.focus();
    });

    document.getElementById('request-preview-btn')?.addEventListener('click', () => {
        composerTools.closeAfterAction();
        app.openPromptPreview();
    });
}
