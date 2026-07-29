import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let assertions = 0;

function check(condition, message) {
    assert.ok(condition, message);
    assertions += 1;
}

async function read(relativePath) {
    return readFile(path.join(root, relativePath), 'utf8');
}

async function readJson(relativePath) {
    return JSON.parse(await read(relativePath));
}

async function exists(relativePath) {
    try {
        await stat(path.join(root, relativePath));
        return true;
    } catch {
        return false;
    }
}

function runNodeScript(relativePath) {
    const result = spawnSync(process.execPath, [relativePath], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });
    assert.equal(
        result.status,
        0,
        `${relativePath} failed:\n${result.stdout || ''}\n${result.stderr || ''}`
    );
    assertions += 1;
}

const [manifest, packageJson, packageLock, changelog, releaseDoc] = await Promise.all([
    readJson('manifest.json'),
    readJson('package.json'),
    readJson('package-lock.json'),
    read('CHANGELOG.md'),
    read('docs/v5.1.0.3-final-validation.md'),
]);

check(manifest.version === '5.1.0.3', 'Chrome extension version is 5.1.0.3');
check(
    manifest.version_name === manifest.version,
    'Manifest display version matches runtime version'
);
check(packageJson.version === '5.1.0-custom.3', 'Source package version is 5.1.0-custom.3');
check(packageLock.version === packageJson.version, 'Lockfile root version matches package.json');
check(
    packageLock.packages[''].version === packageJson.version,
    'Lockfile package entry matches package.json'
);
check(
    packageJson.scripts['sync:vendor'] === 'node scripts/sync-local-dependency-assets.mjs',
    'Vendor assets are restored from locked dependencies'
);
check(
    packageJson.scripts.precheck === 'npm run sync:vendor',
    'Full check restores vendor assets first'
);
check(
    packageJson.scripts.prebuild === 'npm run sync:vendor',
    'Production build restores vendor assets first'
);
check(changelog.includes('## v5.1.0.3 - 2026-07-30'), 'Changelog starts the 5.1.0.3 release');
check(
    changelog.includes('### Task 16: Integrated regression and release'),
    'Task 16 release notes exist'
);
check(
    releaseDoc.includes('Manual browser acceptance'),
    'Final validation document includes browser acceptance'
);

for (const relativePath of [
    'scripts/build-test-package-v5.1.0.3.ps1',
    'scripts/task14-responsive-check.mjs',
    'scripts/task15-composer-menu-check.mjs',
    'scripts/final-regression-check.mjs',
    'docs/v5.1.0.3-final-validation.md',
    'scripts/sync-local-dependency-assets.mjs',
]) {
    check(await exists(relativePath), `Required release input exists: ${relativePath}`);
}

const vendorSync = await read('scripts/sync-local-dependency-assets.mjs');
check(
    vendorSync.includes('node_modules/katex/dist/fonts'),
    'KaTeX fonts are restored during local build'
);
check(
    vendorSync.includes('vendor/katex/fonts'),
    'Restored fonts target the manifest resource path'
);

const [
    promptController,
    previewHandler,
    promptHandler,
    appController,
    chatController,
    composerTools,
    composerSettings,
] = await Promise.all([
    read('sandbox/controllers/prompt.js'),
    read('background/handlers/session/prompt_preview_handler.js'),
    read('background/handlers/session/prompt_handler.js'),
    read('sandbox/controllers/app_controller.js'),
    read('sandbox/ui/chat.js'),
    read('sandbox/ui/composer_tools.js'),
    read('shared/settings/composer_tools.js'),
]);

check(
    promptController.includes("action: 'PREVIEW_PROMPT'"),
    'Request preview action remains wired'
);
check(
    previewHandler.includes('createPreparedPromptSnapshot'),
    'Preview creates a frozen prompt snapshot'
);
check(
    promptHandler.includes('applyPreparedPromptSnapshot'),
    'Send path reuses the reviewed prompt snapshot'
);
check(
    appController.includes('refreshProviderAwareContextState'),
    'Provider-aware diagnostics refresh remains wired'
);
check(
    chatController.includes('renderPageContextDiagnostics'),
    'Open diagnostics modal can redraw live state'
);
check(
    composerTools.includes('refreshResponsiveLayout'),
    'Responsive composer overflow remains wired'
);
check(composerTools.includes('lastOpenedSubmenu'), 'Hierarchical composer menus remain wired');
check(
    composerSettings.includes('captureActionOrder'),
    'Capture child-action order remains persistent'
);

runNodeScript('scripts/task14-responsive-check.mjs');
runNodeScript('scripts/task15-composer-menu-check.mjs');

console.log(`Task 16 release readiness checks passed: ${assertions}`);
