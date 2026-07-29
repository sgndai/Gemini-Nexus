import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const report = [];

function pass(name, details = '') {
    report.push({ name, status: 'passed', details });
}

async function readProjectFile(relativePath) {
    return readFile(path.join(rootDir, relativePath), 'utf8');
}

async function readJson(relativePath) {
    return JSON.parse(await readProjectFile(relativePath));
}

async function exists(relativePath) {
    try {
        await stat(path.join(rootDir, relativePath));
        return true;
    } catch {
        return false;
    }
}

async function collectFiles(relativePath, predicate) {
    const absolutePath = path.join(rootDir, relativePath);
    const entries = await readdir(absolutePath, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const nextRelativePath = path.posix.join(relativePath, entry.name);
        if (entry.isDirectory()) {
            if (['node_modules', 'dist', 'artifacts', '.git'].includes(entry.name)) continue;
            files.push(...(await collectFiles(nextRelativePath, predicate)));
        } else if (entry.isFile() && predicate(nextRelativePath)) {
            files.push(nextRelativePath);
        }
    }

    return files;
}

function createTextDataUrl(text, type = 'text/plain') {
    return `data:${type};base64,${Buffer.from(text, 'utf8').toString('base64')}`;
}

async function checkReleaseMetadata() {
    const packageJson = await readJson('package.json');
    const packageLock = await readJson('package-lock.json');
    const manifest = await readJson('manifest.json');
    const changelog = await readProjectFile('CHANGELOG.md');
    const firstHeading = changelog.split('\n').find((line) => line.startsWith('## '));
    const parts = manifest.version.split('.');
    const expectedSourceVersion = `${parts.slice(0, 3).join('.')}-custom.${parts[3]}`;

    assert.equal(manifest.version_name, manifest.version);
    assert.equal(packageJson.version, expectedSourceVersion);
    assert.equal(packageLock.version, packageJson.version);
    assert.equal(packageLock.packages[''].version, packageJson.version);
    assert.ok(firstHeading?.includes(`v${manifest.version}`));
    pass('Release metadata', `${manifest.version} / ${packageJson.version}`);
}

async function checkManifestRuntimeFiles() {
    const manifest = await readJson('manifest.json');
    const required = [
        manifest.background.service_worker,
        manifest.side_panel.default_path,
        ...Object.values(manifest.icons || {}),
        ...Object.values(manifest.action?.default_icon || {}),
    ];
    for (const relativePath of required) {
        assert.ok(await exists(String(relativePath)), `Missing manifest file: ${relativePath}`);
    }

    const listedFiles = manifest.content_scripts.flatMap((entry) => entry.js || []);
    assert.equal(
        listedFiles.length,
        new Set(listedFiles).size,
        'Duplicate manifest content script'
    );
    for (const relativePath of listedFiles) {
        assert.ok(await exists(relativePath), `Missing content script: ${relativePath}`);
    }

    const classicSupportFiles = [
        'shared/config/constants_global.js',
        'shared/dom/crop_global.js',
        'shared/media/watermark_remover_global.js',
        'shared/media/youtube_global.js',
        'shared/models/web_model_catalog.js',
        'shared/models/web_thinking_global.js',
        'shared/ui/copy_feedback.js',
        'shared/utils/id_global.js',
    ];
    const runtimeContentFiles = [
        ...(await collectFiles(
            'content',
            (relativePath) => relativePath.endsWith('.js') && !relativePath.endsWith('.test.js')
        )),
        ...classicSupportFiles,
        'vendor/gemini-watermark-remover/content_main.js',
        'vendor/gemini-watermark-remover/page_process_runtime.js',
    ]
        .filter((relativePath) => relativePath !== 'content/cursor/cursor_content.js')
        .sort();

    assert.deepEqual([...new Set(listedFiles)].sort(), runtimeContentFiles);
    pass('Manifest runtime coverage', `${listedFiles.length} content scripts`);
}

async function checkHtmlAndRelativeImports() {
    for (const htmlPath of ['sidepanel/index.html', 'sandbox/index.html', 'settings/index.html']) {
        const html = await readProjectFile(htmlPath);
        for (const match of html.matchAll(/\b(?:href|src)=["']([^"']+)["']/g)) {
            const reference = match[1];
            if (/^(?:https?:|data:|#|\/)/i.test(reference)) continue;
            const resolved = path.posix.normalize(
                path.posix.join(path.posix.dirname(htmlPath), reference)
            );
            assert.ok(await exists(resolved), `${htmlPath} references missing ${reference}`);
        }
    }

    const runtimeRoots = ['background', 'shared', 'services', 'sidepanel', 'sandbox', 'settings'];
    const runtimeFiles = (
        await Promise.all(
            runtimeRoots.map((runtimeRoot) =>
                collectFiles(
                    runtimeRoot,
                    (relativePath) =>
                        /\.(?:js|mjs)$/.test(relativePath) && !relativePath.endsWith('.test.js')
                )
            )
        )
    ).flat();
    const importPattern =
        /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g;

    for (const relativePath of runtimeFiles) {
        const source = await readProjectFile(relativePath);
        for (const match of source.matchAll(importPattern)) {
            const rawSpecifier = match[1] || match[2];
            const specifier = rawSpecifier.split(/[?#]/)[0];
            const resolved = path.posix.normalize(
                path.posix.join(path.posix.dirname(relativePath), specifier)
            );
            const candidates = [
                resolved,
                `${resolved}.js`,
                `${resolved}.mjs`,
                `${resolved}/index.js`,
            ];
            const found = (
                await Promise.all(candidates.map((candidate) => exists(candidate)))
            ).some(Boolean);
            assert.ok(found, `${relativePath} imports missing ${rawSpecifier}`);
        }
    }

    pass('Runtime import graph', `${runtimeFiles.length} runtime modules`);
}

async function checkI18nCoverage() {
    const { translations } = await import(
        pathToFileURL(path.join(rootDir, 'sandbox/core/translations.js')).href
    );
    const sourceFiles = (
        await Promise.all(
            ['sandbox', 'settings'].map((runtimeRoot) =>
                collectFiles(
                    runtimeRoot,
                    (relativePath) =>
                        /\.(?:js|html)$/.test(relativePath) &&
                        !relativePath.endsWith('.test.js') &&
                        relativePath !== 'sandbox/core/translations.js'
                )
            )
        )
    ).flat();
    const patterns = [
        /data-i18n(?:-title|-placeholder)?="([^"]+)"/g,
        /\bt\(\s*['"]([^'"]+)['"]\s*\)/g,
        /\bformatT\(\s*['"]([^'"]+)['"]\s*,/g,
        /\bformat\(\s*['"]([^'"]+)['"]\s*(?:,|\))/g,
        /createSettingsHelpButton\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    const usedKeys = new Set();

    for (const relativePath of sourceFiles) {
        const source = await readProjectFile(relativePath);
        for (const pattern of patterns) {
            for (const match of source.matchAll(pattern)) {
                if (!match[1].includes('${')) usedKeys.add(match[1]);
            }
        }
    }

    for (const key of usedKeys) {
        assert.ok(Object.hasOwn(translations.en, key), `Missing English translation: ${key}`);
        assert.ok(Object.hasOwn(translations.zh, key), `Missing Chinese translation: ${key}`);
    }
    assert.deepEqual(Object.keys(translations.en).sort(), Object.keys(translations.zh).sort());

    const orphanKeys = Object.keys(translations.en).filter((key) => !usedKeys.has(key));
    assert.deepEqual(orphanKeys, [], `Unused sandbox translations: ${orphanKeys.join(', ')}`);
    pass('I18n coverage', `${usedKeys.size} synchronized keys`);
}

async function checkAttachmentFallbacks() {
    const { prepareAttachmentsForRequest, appendAttachmentTextBlocks, getAttachmentCapabilities } =
        await import(pathToFileURL(path.join(rootDir, 'shared/attachments/capabilities.js')).href);
    const attachments = [
        { name: 'photo.png', type: 'image/png', base64: 'data:image/png;base64,iVBORw0KGgo=' },
        {
            name: 'notes.md',
            type: 'text/markdown',
            base64: createTextDataUrl('# Notes', 'text/markdown'),
        },
        {
            name: 'paper.pdf',
            type: 'application/pdf',
            base64: 'data:application/pdf;base64,JVBERi0=',
        },
    ];
    const textOnly = await prepareAttachmentsForRequest(attachments, 'deepseek', 'deepseek-chat');
    assert.equal(textOnly.requestFiles.length, 0);
    assert.deepEqual(textOnly.feedback.ignoredImages, ['photo.png']);
    assert.deepEqual(textOnly.feedback.injectedTextFiles, ['notes.md']);
    assert.deepEqual(textOnly.feedback.skippedPdfs, ['paper.pdf']);
    assert.match(appendAttachmentTextBlocks('Question', textOnly.textBlocks), /notes\.md/);
    assert.match(appendAttachmentTextBlocks('Question', textOnly.textBlocks), /# Notes/);

    const official = await prepareAttachmentsForRequest(
        attachments,
        'official',
        'gemini-3.6-flash'
    );
    assert.equal(official.requestFiles.length, 3);
    assert.equal(getAttachmentCapabilities('deepseek', 'deepseek-chat').imageInput, false);
    assert.equal(getAttachmentCapabilities('openrouter', 'google/gemini-3.1-pro').imageInput, true);
    pass('Attachment capability fallback', 'image, text, and PDF paths');
}

async function checkModelRouteFallback() {
    const { createModelOptions, resolveAvailableChatRoute } = await import(
        pathToFileURL(path.join(rootDir, 'sandbox/ui/model_options.js')).href
    );
    const settings = {
        provider: 'openai',
        openaiBaseUrl: 'https://example.invalid/v1',
        openaiModel: 'remaining-model,second-model',
        openaiSelectedModel: 'remaining-model',
    };
    const options = createModelOptions(settings);
    assert.ok(
        options.some((option) => option.provider === 'openai' && option.model === 'remaining-model')
    );
    assert.ok(!options.some((option) => option.model === 'deleted-model'));
    assert.deepEqual(
        resolveAvailableChatRoute(settings, { provider: 'openai', model: 'deleted-model' }),
        {
            provider: 'openai',
            model: 'remaining-model',
        }
    );
    pass('Provider and model routing', 'deleted model falls back without placeholder');
}

async function checkPageContextPreferences() {
    const {
        DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES,
        getPageContextAdapterForUrl,
        normalizePageContextSelectionPreferences,
        updatePageContextSelectionPreference,
    } = await import(pathToFileURL(path.join(rootDir, 'shared/settings/page_context.js')).href);
    const defaults = normalizePageContextSelectionPreferences();
    assert.equal(defaults.chatgpt.count, 10);
    assert.equal(defaults.discourse.count, 30);
    assert.equal(getPageContextAdapterForUrl('https://chatgpt.com/c/12345678-abcd'), 'chatgpt');
    assert.equal(
        getPageContextAdapterForUrl(
            'https://chatgpt.com/g/g-p-project/c/6a1b377b-b044-83a9-b762-de680e95cb15'
        ),
        'chatgpt'
    );
    assert.equal(getPageContextAdapterForUrl('https://linux.do/t/topic/123'), 'discourse');
    const remembered = updatePageContextSelectionPreference(defaults, 'chatgpt', {
        mode: 'manual',
        unitIds: ['round-4'],
    });
    assert.equal(remembered.chatgpt.mode, DEFAULT_PAGE_CONTEXT_SELECTION_PREFERENCES.chatgpt.mode);
    assert.deepEqual(remembered.chatgpt.unitIds, []);
    pass('Page-context preferences', 'ChatGPT 10 rounds / Discourse top 30');
}

async function checkConversationOutline() {
    const { buildConversationOutlineTurns, findActiveConversationTurn } = await import(
        pathToFileURL(path.join(rootDir, 'sandbox/ui/conversation_outline.js')).href
    );
    const session = {
        id: 'session-1',
        messages: [
            { role: 'user', text: '# First question\nDetails' },
            { role: 'ai', text: 'Answer' },
            { role: 'user', kind: 'tool-output', text: '[Tool Output: browser]' },
            { role: 'ai', text: 'Tool explanation' },
            { role: 'user', text: '', attachments: [{ name: 'notes.md' }] },
        ],
    };
    const turns = buildConversationOutlineTurns(session, {
        isGenerating: true,
        generatingSessionId: 'session-1',
        fallbackLabel: 'Untitled',
    });
    assert.equal(turns.length, 2);
    assert.equal(turns[0].title, 'First question');
    assert.equal(turns[1].title, 'notes.md');
    assert.equal(turns[1].isGenerating, true);
    const anchors = new Map([
        [0, { offsetTop: 20 }],
        [4, { offsetTop: 220 }],
    ]);
    const history = {
        scrollTop: 180,
        querySelector(selector) {
            const index = Number(selector.match(/="(\d+)"/)?.[1]);
            return anchors.get(index) || null;
        },
    };
    assert.equal(findActiveConversationTurn(turns, history)?.messageIndex, 4);
    pass('Conversation outline', 'real user turns and scroll tracking');
}

async function loadClassicAdapter(relativePath, href) {
    const source = await readProjectFile(relativePath);
    const windowObject = { location: { href } };
    const context = vm.createContext({
        window: windowObject,
        URL,
        URLSearchParams,
        performance: { now: () => 0 },
        TextDecoder,
        TextEncoder,
        atob,
        btoa,
        console,
        setTimeout,
        clearTimeout,
    });
    windowObject.window = windowObject;
    vm.runInContext(source, context, { filename: relativePath });
    return windowObject;
}

function createChatGptConversation(roundCount = 12) {
    const mapping = {};
    let parent = null;
    let currentNode = null;
    for (let index = 1; index <= roundCount; index += 1) {
        const userId = `user-${index}`;
        const assistantId = `assistant-${index}`;
        mapping[userId] = {
            parent,
            children: [assistantId],
            message: {
                id: `user-message-${index}`,
                author: { role: 'user' },
                content: { content_type: 'text', parts: [`Question ${index}`] },
            },
        };
        mapping[assistantId] = {
            parent: userId,
            children: index < roundCount ? [`user-${index + 1}`] : [],
            message: {
                id: `assistant-message-${index}`,
                author: { role: 'assistant' },
                content: { content_type: 'text', parts: [`Answer ${index}`] },
            },
        };
        parent = assistantId;
        currentNode = assistantId;
    }
    return { id: 'conversation-many', title: 'Many rounds', current_node: currentNode, mapping };
}

async function checkSourceAdapters() {
    const chatWindow = await loadClassicAdapter(
        'content/page_adapters/chatgpt.js',
        'https://chatgpt.com/c/12345678-abcd'
    );
    const chatAdapter = chatWindow.GeminiChatGptPageAdapter;
    assert.equal(
        chatAdapter.extractConversationId(
            'https://chatgpt.com/g/g-p-6a149f1212e481918bbf3d721f3bc6e2/c/6a1b377b-b044-83a9-b762-de680e95cb15'
        ),
        '6a1b377b-b044-83a9-b762-de680e95cb15'
    );
    const chatResult = chatAdapter.conversationToMarkdown(
        createChatGptConversation(12),
        'conversation-many',
        { selection: { mode: 'recent', count: 10, roleMode: 'all' } }
    );
    assert.equal(chatResult.selectedRounds.length, 10);
    assert.equal(chatResult.messages.length, 20);
    assert.ok(!chatResult.markdown.includes('Question 1\n'));
    assert.ok(chatResult.markdown.includes('Question 3'));
    assert.ok(chatResult.markdown.includes('Answer 12'));

    const discourseWindow = await loadClassicAdapter(
        'content/page_adapters/discourse_topic.js',
        'https://linux.do/t/example/123'
    );
    const discourseAdapter = discourseWindow.GeminiDiscourseTopicPageAdapter;
    const posts = [
        {
            id: '1',
            postNumber: 1,
            isMainPost: true,
            isOp: true,
            likeCount: 0,
            replyToPostNumber: 0,
        },
        {
            id: '2',
            postNumber: 2,
            isMainPost: false,
            isOp: false,
            likeCount: 2,
            replyToPostNumber: 1,
        },
        {
            id: '3',
            postNumber: 3,
            isMainPost: false,
            isOp: false,
            likeCount: 5,
            replyToPostNumber: 2,
        },
        {
            id: '4',
            postNumber: 4,
            isMainPost: false,
            isOp: false,
            likeCount: 0,
            replyToPostNumber: 0,
        },
    ];
    const defaultSelection = discourseAdapter.normalizeSelection(null, posts);
    assert.deepEqual(
        Array.from(
            discourseAdapter.selectPosts(posts, defaultSelection),
            (post) => post.postNumber
        ),
        [1, 2, 3]
    );
    const withAncestors = discourseAdapter.normalizeSelection(
        { mode: 'manual', unitIds: ['post-3'], includeReplyAncestors: true },
        posts
    );
    assert.deepEqual(
        Array.from(discourseAdapter.selectPosts(posts, withAncestors), (post) => post.postNumber),
        [1, 2, 3]
    );
    pass('Source adapters', 'ChatGPT recent rounds and Discourse top-liked selection');
}

async function checkTask10ReworkGuards() {
    const promptHandler = await readProjectFile('background/handlers/session/prompt_handler.js');
    assert.match(promptHandler, /createRunLaneKey\(request\)/);
    assert.match(promptHandler, /this\.activeRuns\.get\(laneKey\)/);
    assert.match(promptHandler, /this\.activeRuns\.set\(laneKey, run\)/);
    assert.match(promptHandler, /this\.activeRuns\.get\(run\.laneKey\) !== run/);

    const sidebar = await readProjectFile('sandbox/ui/sidebar.js');
    const sidebarCodeLines = sidebar.split('\n').filter((line) => {
        const trimmed = line.trim();
        return trimmed && !trimmed.startsWith('//');
    }).length;
    assert.ok(sidebarCodeLines < 540, `sidebar.js still has ${sidebarCodeLines} code lines`);
    assert.ok(await exists('sandbox/ui/sidebar_outline.js'));
    assert.ok(await exists('sandbox/ui/sidebar_interactions.js'));

    const headerCss = await readProjectFile('css/header.css');
    assert.match(headerCss, /\.model-picker-option\s*{[^}]*min-height:\s*54px/s);

    const nativeLoggerTest = await readProjectFile('scripts/install-native-logger.test.js');
    assert.match(nativeLoggerTest, /process\.platform\s*===\s*['"]win32['"]/);
    assert.match(nativeLoggerTest, /statSync\(hostScriptPath\)\.mode\s*&\s*0o111/);

    const buildScript = await readProjectFile('scripts/build-test-package-v5.1.0.2.ps1');
    assert.match(buildScript, /StandardOutputEncoding\s*=\s*\$Utf8NoBom/);
    assert.match(buildScript, /StandardErrorEncoding\s*=\s*\$Utf8NoBom/);
    assert.match(buildScript, /\$env:NO_COLOR\s*=\s*"1"/);
    assert.match(buildScript, /--reporter=default/);
    assert.match(buildScript, /--color=false/);
    assert.match(buildScript, /Write-VitestSummary/);
    assert.match(buildScript, /SeparateOnly\s+\$true/);
    assert.match(buildScript, /已停止正式扩展打包/);
    assert.ok(!buildScript.includes('Tee-Object'));

    pass(
        'Task 10 R2.3 guards',
        'UTF-8 compact logs, strict release gate, Windows-safe native test, model picker target'
    );
}

async function checkDiagnosticLog() {
    const { formatLogDownloadText } = await import(
        pathToFileURL(path.join(rootDir, 'sandbox/ui/settings/log_download.js')).href
    );
    const output = formatLogDownloadText(
        [
            {
                timestamp: 1,
                level: 'ERROR',
                context: 'Request',
                message: 'Bearer top-secret',
                data: { apiKey: 'secret', url: 'https://example.invalid/?token=secret' },
            },
        ],
        { extensionVersion: '5.1.0.2' }
    );
    assert.ok(output.includes('Gemini Nexus Diagnostic Log'));
    assert.ok(output.includes('[REDACTED]'));
    assert.ok(!output.includes('top-secret'));
    assert.ok(!output.includes('token=secret'));
    const emptyOutput = formatLogDownloadText([], {});
    assert.ok(emptyOutput.includes('No captured logs'));
    pass('Diagnostic export', 'empty-log output and secret redaction');
}

async function checkProviderAwareContextRefresh() {
    const appController = await readProjectFile('sandbox/controllers/app_controller.js');
    const chatController = await readProjectFile('sandbox/ui/chat.js');
    const translations = await readProjectFile('sandbox/core/translations.js');
    const inputCss = await readProjectFile('css/input.css');

    assert.match(appController, /buildProviderAwarePageContextDiagnostics/);
    assert.match(appController, /requestContext:\s*\{[\s\S]*provider,[\s\S]*model,/);
    assert.match(
        appController,
        /conversationMemory:\s*\{[\s\S]*effective:\s*provider !== ['"]web['"]/
    );
    assert.match(
        appController,
        /refreshProviderAwareContextState\(\{ invalidatePreview: true \}\)/
    );
    assert.match(chatController, /conversationMemory\?\.provider/);
    assert.match(chatController, /renderPageContextDiagnostics\(this\.diagnosticsDialog,/);
    assert.match(chatController, /elements\.panel\.dataset\.provider = provider/);
    assert.match(chatController, /elements\.applyButton\.disabled = isWeb/);
    assert.match(chatController, /refreshSourceSelection: sourceSelectionChanged/);
    assert.match(translations, /网页端历史由 Gemini Web 管理，API 记忆设置不适用/);
    assert.match(inputCss, /\.conversation-memory-apply:disabled/);

    pass(
        'Provider-aware context refresh',
        'live route metadata, open-dialog redraw, Web/API control gating, preview invalidation'
    );
}

async function checkResponsiveComposerLayout() {
    const composerTools = await readProjectFile('sandbox/ui/composer_tools.js');
    const inputCss = await readProjectFile('css/input.css');
    const baseCss = await readProjectFile('css/base.css');

    assert.match(composerTools, /RESPONSIVE_TOOL_PRIORITY/);
    assert.match(composerTools, /new ResizeObserver/);
    assert.match(composerTools, /refreshResponsiveLayout/);
    assert.match(composerTools, /responsiveOverflow/);
    assert.match(composerTools, /this\.layout\.more\.forEach/);
    assert.match(composerTools, /id !== ['"]page['"]/);
    assert.match(inputCss, /\.input-wrapper\s*{[^}]*max-width:\s*none/s);
    assert.match(inputCss, /\.composer-actions-left\s*{[^}]*max-width:\s*100%/s);
    assert.match(inputCss, /#preset-btn-label\s*{[^}]*text-overflow:\s*ellipsis/s);
    assert.match(inputCss, /@container\s*\(max-width:\s*360px\)/);
    assert.doesNotMatch(baseCss, /--composer-max-width/);

    pass(
        'Responsive composer layout',
        'container-width composer, reversible overflow, protected actions, preset truncation'
    );
}

async function checkUnifiedComposerMenus() {
    const composerTools = await readProjectFile('sandbox/ui/composer_tools.js');
    const composerSettings = await readProjectFile('shared/settings/composer_tools.js');
    const footer = await readProjectFile('sandbox/ui/templates/footer.js');
    const toolEvents = await readProjectFile('sandbox/boot/tool_button_events.js');
    const inputCss = await readProjectFile('css/input.css');

    assert.match(composerSettings, /COMPOSER_TOOL_DEFINITIONS/);
    assert.match(composerSettings, /COMPOSER_CAPTURE_ACTION_DEFINITIONS/);
    assert.match(composerTools, /lastOpenedSubmenu/);
    assert.match(composerTools, /positionComposerMenu/);
    assert.match(composerTools, /composer-tool-group-children/);
    assert.match(composerTools, /captureActionOrder/);
    assert.match(composerTools, /captureActions/);
    assert.match(footer, /data-capture-action-id="ocr"/);
    assert.match(footer, /data-capture-action-id="screenshot_translate"/);
    assert.match(footer, /data-capture-action-id="snip"/);
    assert.doesNotMatch(toolEvents, /function toggleMenu/);
    assert.match(inputCss, /\.tools-menu-item \.tool-icon-browser-control/);

    pass(
        'Unified composer menus',
        'shared registry, nested menus, grouped capture actions, layered Escape, shared icons'
    );
}

async function checkTask16ReleaseReadiness() {
    const manifest = await readJson('manifest.json');
    const packageJson = await readJson('package.json');
    const packageLock = await readJson('package-lock.json');
    const changelog = await readProjectFile('CHANGELOG.md');
    const releaseDoc = await readProjectFile('docs/v5.1.0.3-final-validation.md');
    const releaseBuilder = await readProjectFile('scripts/build-test-package-v5.1.0.3.ps1');
    const releaseCheck = await readProjectFile('scripts/task16-release-check.mjs');
    const vendorSync = await readProjectFile('scripts/sync-local-dependency-assets.mjs');

    assert.equal(manifest.version, '5.1.0.3');
    assert.equal(manifest.version_name, '5.1.0.3');
    assert.equal(packageJson.version, '5.1.0-custom.3');
    assert.equal(packageLock.version, '5.1.0-custom.3');
    assert.equal(packageLock.packages[''].version, '5.1.0-custom.3');
    assert.equal(packageJson.scripts['check:release'], 'node scripts/task16-release-check.mjs');
    assert.equal(
        packageJson.scripts['sync:vendor'],
        'node scripts/sync-local-dependency-assets.mjs'
    );
    assert.equal(packageJson.scripts.precheck, 'npm run sync:vendor');
    assert.equal(packageJson.scripts.prebuild, 'npm run sync:vendor');
    assert.match(changelog, /^## v5\.1\.0\.3 - 2026-07-30$/m);
    assert.match(changelog, /^### Task 16: Integrated regression and release$/m);
    assert.match(releaseDoc, /Any failed gate prevents publication of the extension ZIP/);
    assert.match(releaseBuilder, /ExpectedPackageVersion = "5\.1\.0-custom\.3"/);
    assert.match(releaseBuilder, /ExpectedExtensionVersion = "5\.1\.0\.3"/);
    assert.match(releaseBuilder, /Task 16 发布就绪检查/);
    assert.match(releaseBuilder, /已停止正式扩展打包/);
    assert.match(releaseCheck, /task15-composer-menu-check\.mjs/);
    assert.match(vendorSync, /node_modules\/katex\/dist\/fonts/);
    assert.match(vendorSync, /vendor\/katex\/fonts/);

    pass(
        'Task 16 release readiness',
        '5.1.0.3 metadata, integrated gates, strict builder, release documentation'
    );
}

async function checkRequestPreviewPipeline() {
    const footer = await readProjectFile('sandbox/ui/templates/footer.js');
    const promptController = await readProjectFile('sandbox/controllers/prompt.js');
    const previewHandler = await readProjectFile(
        'background/handlers/session/prompt_preview_handler.js'
    );
    const promptHandler = await readProjectFile('background/handlers/session/prompt_handler.js');
    const dispatcher = await readProjectFile('background/managers/session/request_dispatcher.js');
    const requestPreview = await readProjectFile('sandbox/ui/request_preview.js');

    assert.match(footer, /id="request-preview-btn"/);
    assert.match(promptController, /action:\s*['"]PREVIEW_PROMPT['"]/);
    assert.match(promptController, /preparedPromptSnapshot/);
    assert.match(previewHandler, /createPreparedPromptSnapshot/);
    assert.match(promptHandler, /applyPreparedPromptSnapshot/);
    assert.match(dispatcher, /sanitizePreviewValue/);
    assert.match(dispatcher, /buildOfficialRequest/);
    assert.match(dispatcher, /buildOpenAIRequest/);
    assert.match(dispatcher, /buildAnthropicRequest/);
    assert.match(dispatcher, /buildWebRequest/);
    assert.match(requestPreview, /data-preview-tab="readable"/);
    assert.match(requestPreview, /data-preview-tab="raw"/);
    assert.ok(await exists('css/request_preview.css'));

    pass(
        'Pre-send request preview',
        'shared provider builders, redacted raw JSON, frozen reviewed prompt snapshot'
    );
}

await checkReleaseMetadata();
await checkManifestRuntimeFiles();
await checkHtmlAndRelativeImports();
await checkI18nCoverage();
await checkAttachmentFallbacks();
await checkModelRouteFallback();
await checkPageContextPreferences();
await checkConversationOutline();
await checkSourceAdapters();
await checkDiagnosticLog();
await checkTask10ReworkGuards();
await checkRequestPreviewPipeline();
await checkProviderAwareContextRefresh();
await checkResponsiveComposerLayout();
await checkUnifiedComposerMenus();
await checkTask16ReleaseReadiness();

const summary = {
    status: 'passed',
    checkedAt: new Date().toISOString(),
    checks: report,
};

if (process.argv.includes('--json')) {
    console.log(JSON.stringify(summary, null, 2));
} else {
    for (const item of report) {
        console.log(`PASS ${item.name}${item.details ? `: ${item.details}` : ''}`);
    }
    console.log(`Final regression smoke checks passed: ${report.length}`);
}
