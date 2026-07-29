# Maintaining the custom Gemini Nexus build

The custom build intentionally keeps Chrome's four-part extension version separate from npm's SemVer version:

- `manifest.json`: `5.1.0.1`
- `package.json` and `package-lock.json`: `5.1.0-custom.1`

For a future upstream `5.1.1`, use `5.1.1.1` in the manifest and `5.1.1-custom.1` in npm metadata.

## One-time repository setup

Do not maintain future updates by overwriting extracted ZIP files. Start from a Git clone of the original repository and keep the original project as the `upstream` remote.

```powershell
 git clone <your-fork-or-original-url> Gemini-Nexus
 Set-Location Gemini-Nexus
 git remote add upstream <original-repository-url>
 git fetch upstream --tags
```

Keep each custom concern in a separate commit. The recommended order is:

1. Generation request isolation and draft preservation.
2. Streaming scroll lock.
3. Live Artifacts stable final rendering.
4. Code-block view and wrapping controls.
5. Composer layout and System Instruction presets.
6. ChatGPT conversation adapter.
7. Custom version metadata and maintenance files.

This order makes conflicts smaller and lets individual changes be dropped if upstream implements the same feature.

## Export the custom patch series

After the custom commits are clean and ordered, export them into a directory that is not included in the extension package:

```powershell
 New-Item -ItemType Directory -Force .\patches\custom | Out-Null
 git format-patch <upstream-base-tag>..HEAD -o .\patches\custom
```

Review the generated patch list before an update. Never include `node_modules`, `dist`, or `artifacts` in the patch series.

## Rebase the custom build onto a new upstream tag

The helper script creates a new branch from the requested upstream tag and applies every patch with Git's three-way merge support:

```powershell
 pwsh -File .\scripts\update-custom-from-upstream.ps1 -UpstreamTag v5.1.1
```

The default branch name for `v5.1.1` is `custom/5.1.1.1`.

If a conflict occurs, the script stops without overwriting either side:

```powershell
 git status
 # edit only the conflicted files
 git add <resolved-files>
 git am --continue
```

To abandon the attempt:

```powershell
 git am --abort
```

## Conflict priorities

When upstream changes the same code, preserve upstream bug fixes first, then reapply only the smallest custom entry points:

- Keep tool layout validation and preset storage in their dedicated settings modules.
- Keep ChatGPT extraction in `content/page_adapters/chatgpt.js`; only the adapter call belongs in `content/messages.js`.
- Keep code-block preference logic in the dedicated code-block modules.
- Avoid copying old whole-file versions over the new upstream files.

If upstream has independently implemented an equivalent feature, omit that patch rather than forcing both implementations to coexist.

## Version and validation checklist

For upstream `5.1.1`, set:

```text
manifest.json:       5.1.1.1
manifest version_name: 5.1.1.1
package.json:        5.1.1-custom.1
package-lock.json:   5.1.1-custom.1
CHANGELOG heading:   v5.1.1.1
```

Then run:

```powershell
 npm ci
 npm run check
 npm run package:extension
```

Confirm that `artifacts/chrome-extension/manifest.json` reports the four-part extension version and that `build-info.json` records both `extensionVersion` and `sourceVersion`.
