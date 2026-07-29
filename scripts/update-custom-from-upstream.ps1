[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$UpstreamTag,

    [string]$UpstreamRemote = "upstream",

    [string]$PatchDirectory = "patches/custom",

    [string]$BranchName
)

$ErrorActionPreference = "Stop"

function Invoke-Git {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)

    & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "Git is not installed or is not available in PATH."
}

$repoRoot = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($repoRoot)) {
    throw "Run this script inside a Git clone of the upstream project, not inside an extracted ZIP."
}

Set-Location $repoRoot

$dirty = (& git status --porcelain)
if ($LASTEXITCODE -ne 0) {
    throw "Unable to inspect the Git working tree."
}
if ($dirty) {
    throw "The working tree is not clean. Commit or stash local changes before updating."
}

$remoteNames = @(& git remote)
if ($remoteNames -notcontains $UpstreamRemote) {
    throw "Remote '$UpstreamRemote' does not exist. Add it with: git remote add $UpstreamRemote <original-repository-url>"
}

Invoke-Git fetch $UpstreamRemote --tags

$tagRef = "refs/tags/$UpstreamTag"
& git show-ref --verify --quiet $tagRef
if ($LASTEXITCODE -ne 0) {
    throw "Tag '$UpstreamTag' was not found after fetching '$UpstreamRemote'."
}

if ([string]::IsNullOrWhiteSpace($BranchName)) {
    $normalizedTag = $UpstreamTag.TrimStart('v')
    $BranchName = "custom/$normalizedTag.1"
}

& git show-ref --verify --quiet "refs/heads/$BranchName"
if ($LASTEXITCODE -eq 0) {
    throw "Local branch '$BranchName' already exists. Choose another -BranchName or delete the old branch."
}

$resolvedPatchDirectory = Join-Path $repoRoot $PatchDirectory
if (-not (Test-Path $resolvedPatchDirectory -PathType Container)) {
    throw "Patch directory '$resolvedPatchDirectory' does not exist. Export the custom commits with git format-patch first."
}

$patches = @(Get-ChildItem -Path $resolvedPatchDirectory -Filter "*.patch" -File | Sort-Object Name)
if ($patches.Count -eq 0) {
    throw "No .patch files were found in '$resolvedPatchDirectory'."
}

Invoke-Git switch --create $BranchName $UpstreamTag

try {
    foreach ($patch in $patches) {
        Write-Host "Applying $($patch.Name)..."
        Invoke-Git am --3way $patch.FullName
    }
} catch {
    Write-Warning "Patch application stopped. Resolve the reported conflicts, then run 'git am --continue'."
    Write-Warning "To abandon this update attempt, run 'git am --abort'."
    throw
}

Write-Host "Custom patches were applied to '$BranchName'."
Write-Host "Next: update manifest/package versions, run npm ci, npm run check, and npm run package:extension."
