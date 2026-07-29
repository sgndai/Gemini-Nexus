import { cp, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = [
    {
        source: 'node_modules/katex/dist/katex.min.css',
        target: 'vendor/katex/katex.min.css',
    },
    {
        source: 'node_modules/katex/dist/fonts',
        target: 'vendor/katex/fonts',
    },
    {
        source: 'node_modules/highlight.js/styles/atom-one-dark.min.css',
        target: 'vendor/highlight.js/atom-one-dark.min.css',
    },
    {
        source: 'node_modules/highlight.js/styles/atom-one-light.min.css',
        target: 'vendor/highlight.js/atom-one-light.min.css',
    },
];

async function ensureExists(relativePath) {
    try {
        await stat(path.join(root, relativePath));
    } catch {
        throw new Error(
            `Missing dependency asset: ${relativePath}. Run npm ci before the project gate.`
        );
    }
}

for (const asset of assets) {
    await ensureExists(asset.source);
    const target = path.join(root, asset.target);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(root, asset.source), target, { recursive: true, force: true });
}

console.log(`Synchronized ${assets.length} local dependency asset groups.`);
