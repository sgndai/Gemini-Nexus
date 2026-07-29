import {
    createWebModelOptionMarkup,
    createWebModelOptions,
} from '../../../shared/models/web_models.js';
import { TemplateIcons } from './icons.js';

const defaultModelLabel = createWebModelOptions()[0]?.label || '';

export const HeaderTemplate = `
    <!-- HEADER -->
    <div class="header">
        <div class="header-left">
            <button id="history-toggle" class="icon-btn" data-i18n-title="toggleHistory" title="Chat History">
                ${TemplateIcons.SIDEBAR_TOGGLE}
            </button>

            <div class="model-select-wrapper">
                <select id="model-select" class="model-native-select" data-i18n-title="modelSelectTooltip" title="Select Model (Tab to cycle)" aria-hidden="true" tabindex="-1">
                    ${createWebModelOptionMarkup()}
                </select>
                <button id="model-picker-trigger" class="model-picker-trigger" type="button" data-i18n-title="modelSelectTooltip" title="Select Model (Tab to cycle)" aria-haspopup="dialog" aria-expanded="false" aria-controls="model-picker-menu">
                    <span class="model-picker-current">
                        <span class="model-picker-current-model">${defaultModelLabel}</span>
                        <span class="model-picker-current-provider"></span>
                    </span>
                    <span class="model-picker-trigger-chevron" aria-hidden="true">${TemplateIcons.CHEVRON_DOWN}</span>
                </button>
                <button id="web-thinking-toggle" class="web-thinking-toggle" type="button" hidden data-i18n-title="headerThinkingToggleAria" title="Toggle thinking level" aria-label="Toggle thinking level" aria-pressed="false">
                    ${TemplateIcons.ZAP}
                </button>
                <div id="model-picker-menu" class="model-picker-menu" data-view="providers" role="dialog" hidden>
                    <section class="model-picker-provider-pane" aria-label="Model providers">
                        <div class="model-picker-pane-title" data-i18n="modelProviders">Providers</div>
                        <div id="model-picker-provider-list" class="model-picker-provider-list" role="listbox"></div>
                    </section>
                    <section class="model-picker-model-pane" aria-label="Models">
                        <div class="model-picker-model-header">
                            <button id="model-picker-back" class="model-picker-back" type="button" data-i18n-title="backToModelProviders" title="Back to providers" aria-label="Back to providers">
                                ${TemplateIcons.CHEVRON_LEFT}
                            </button>
                            <div id="model-picker-provider-title" class="model-picker-provider-title"></div>
                        </div>
                        <div id="model-picker-listbox" class="model-picker-listbox" role="listbox"></div>
                    </section>
                </div>
            </div>
        </div>

        <div class="header-right">
            <button id="tab-switcher-btn" class="icon-btn" hidden data-i18n-title="selectTabTooltip" title="Select a tab to control">
                ${TemplateIcons.ACTIVE_TAB}
            </button>
            <button id="open-full-page-btn" class="icon-btn" data-i18n-title="openFullPageTooltip" title="Open in Full Page">
                ${TemplateIcons.EXTERNAL_OPEN}
            </button>
            <button id="new-chat-header-btn" class="icon-btn" data-i18n-title="newChatTooltip" title="New Chat">
                ${TemplateIcons.NEW_CHAT}
            </button>
        </div>
    </div>
`;
