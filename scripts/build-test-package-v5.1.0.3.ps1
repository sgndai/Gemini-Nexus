param(
    [string]$SourceZip = "",
    [string]$OutputDirectory = "D:\ALS\Downloads",
    [string]$ExpectedSourceHash = "",
    [string]$GeminiWebHtml = "",
    [string]$GeminiWebScript = "",
    [string]$ReuseNodeModulesFrom = ""
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false

$ReleaseName = "Gemini-Nexus-v5.1.0.3-final"
$ExpectedPackageVersion = "5.1.0-custom.3"
$ExpectedExtensionVersion = "5.1.0.3"
$ExpectedReleaseSourceHash = ""
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$AnsiPattern = [regex]::new("`e\[[0-?]*[ -/]*[@-~]")

[Console]::InputEncoding = $Utf8NoBom
[Console]::OutputEncoding = $Utf8NoBom
$OutputEncoding = $Utf8NoBom
$env:NO_COLOR = "1"
$env:FORCE_COLOR = "0"

if ([string]::IsNullOrWhiteSpace($SourceZip)) {
    $SourceZip = Join-Path $PSScriptRoot "$ReleaseName-source.zip"
    if (-not (Test-Path -LiteralPath $SourceZip)) {
        $SourceZip = Join-Path $OutputDirectory "$ReleaseName-source.zip"
    }
}

$SourceZip = [System.IO.Path]::GetFullPath($SourceZip)
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
$WorkRoot = Join-Path $OutputDirectory "$ReleaseName-build"
$Project = Join-Path $WorkRoot "Gemini-Nexus-main"
$ExtensionDirectory = Join-Path $Project "artifacts\chrome-extension"
$ExtensionZip = Join-Path $OutputDirectory "gemini-nexus-v5.1.0.3-final.zip"
$ExtensionHashFile = "$ExtensionZip.sha256"
$BuildLog = Join-Path $OutputDirectory "gemini-nexus-v5.1.0.3-final-build.log"
$VitestLog = Join-Path $OutputDirectory "gemini-nexus-v5.1.0.3-final-vitest.log"
$VitestSummary = Join-Path $OutputDirectory "gemini-nexus-v5.1.0.3-final-vitest-summary.txt"
$FailureSummary = Join-Path $OutputDirectory "gemini-nexus-v5.1.0.3-final-failures.txt"

$ValidationFailures = [System.Collections.Generic.List[string]]::new()

function Normalize-NativeText {
    param([AllowEmptyString()][string]$Text)

    if ([string]::IsNullOrEmpty($Text)) {
        return ""
    }

    $clean = $AnsiPattern.Replace($Text, "")
    $clean = $clean.Replace("`r`n", "`n").Replace("`r", "`n")
    return $clean.TrimEnd("`n")
}

function Append-Utf8Text {
    param(
        [Parameter(Mandatory)][string]$Path,
        [AllowEmptyString()][string]$Text
    )

    [System.IO.File]::AppendAllText($Path, $Text, $Utf8NoBom)
}

function Write-LogLine {
    param(
        [AllowEmptyString()][string]$Text,
        [string]$LogPath = $BuildLog,
        [switch]$NoConsole
    )

    $line = [string]$Text
    Append-Utf8Text -Path $LogPath -Text ($line + [Environment]::NewLine)
    if (-not $NoConsole) {
        [Console]::WriteLine($line)
    }
}

function Write-LogBlock {
    param(
        [AllowEmptyString()][string]$Text,
        [string]$LogPath = $BuildLog,
        [switch]$NoConsole
    )

    $normalized = Normalize-NativeText $Text
    if ([string]::IsNullOrEmpty($normalized)) {
        return
    }

    foreach ($line in $normalized.Split("`n")) {
        Write-LogLine -Text $line -LogPath $LogPath -NoConsole:$NoConsole
    }
}

function Write-Step {
    param([Parameter(Mandatory)][string]$Name)

    Write-LogLine ""
    Write-LogLine "============================================================"
    Write-LogLine $Name
    Write-LogLine "============================================================"
}

function Resolve-NativeCommand {
    param([Parameter(Mandatory)][string[]]$Candidates)

    foreach ($candidate in $Candidates) {
        $command = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($null -ne $command) {
            return $command.Source
        }
    }

    throw "找不到命令：$($Candidates -join ', ')"
}

function Resolve-NpmCliScript {
    param(
        [Parameter(Mandatory)][string]$NodeCommand,
        [Parameter(Mandatory)][string]$NpmCommand
    )

    $nodeDirectory = Split-Path -Parent $NodeCommand
    $npmDirectory = Split-Path -Parent $NpmCommand
    $candidatePaths = @(
        (Join-Path $npmDirectory "node_modules\npm\bin\npm-cli.js"),
        (Join-Path $npmDirectory "node_modules\npm\bin\npm-cli.cjs"),
        (Join-Path $nodeDirectory "node_modules\npm\bin\npm-cli.js"),
        (Join-Path $nodeDirectory "node_modules\npm\bin\npm-cli.cjs"),
        (Join-Path $env:APPDATA "npm\node_modules\npm\bin\npm-cli.js"),
        (Join-Path $env:APPDATA "npm\node_modules\npm\bin\npm-cli.cjs")
    ) | Select-Object -Unique

    foreach ($candidatePath in $candidatePaths) {
        if (Test-Path -LiteralPath $candidatePath -PathType Leaf) {
            return [System.IO.Path]::GetFullPath($candidatePath)
        }
    }

    throw "已找到 npm 命令，但找不到 npm-cli.js。npm：$NpmCommand；已检查：$($candidatePaths -join ', ')"
}

function Invoke-NpmStep {
    param(
        [Parameter(Mandatory)][string]$Name,
        [string[]]$Arguments = @(),
        [bool]$Fatal = $true,
        [string]$SeparateLog = "",
        [bool]$SeparateOnly = $false,
        [AllowEmptyString()][string]$WorkingDirectory = ""
    )

    $npmArguments = @($script:NpmCliScript) + @($Arguments)
    Invoke-NativeStep `
        -Name $Name `
        -Command $script:NodeCommand `
        -Arguments $npmArguments `
        -Fatal $Fatal `
        -SeparateLog $SeparateLog `
        -SeparateOnly $SeparateOnly `
        -WorkingDirectory $WorkingDirectory
}

function Resolve-ProcessWorkingDirectory {
    param([AllowEmptyString()][string]$RequestedDirectory)

    if (-not [string]::IsNullOrWhiteSpace($RequestedDirectory)) {
        $resolvedDirectory = [System.IO.Path]::GetFullPath($RequestedDirectory)
        if (-not (Test-Path -LiteralPath $resolvedDirectory -PathType Container)) {
            throw "命令工作目录不存在：$resolvedDirectory"
        }
        return $resolvedDirectory
    }

    if (Test-Path -LiteralPath $Project -PathType Container) {
        return $Project
    }

    if (Test-Path -LiteralPath $OutputDirectory -PathType Container) {
        return $OutputDirectory
    }

    return [System.IO.Path]::GetTempPath()
}

function Invoke-CapturedProcess {
    param(
        [Parameter(Mandatory)][string]$Command,
        [string[]]$Arguments = @(),
        [AllowEmptyString()][string]$WorkingDirectory = ""
    )

    $effectiveWorkingDirectory = Resolve-ProcessWorkingDirectory -RequestedDirectory $WorkingDirectory

    $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.CreateNoWindow = $true
    $startInfo.WorkingDirectory = $effectiveWorkingDirectory
    $startInfo.StandardOutputEncoding = $Utf8NoBom
    $startInfo.StandardErrorEncoding = $Utf8NoBom

    $startInfo.FileName = $Command
    foreach ($argument in $Arguments) {
        [void]$startInfo.ArgumentList.Add([string]$argument)
    }

    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $startInfo

    try {
        if (-not $process.Start()) {
            throw "无法启动命令：$Command"
        }

        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $process.WaitForExit()
        $stdout = $stdoutTask.GetAwaiter().GetResult()
        $stderr = $stderrTask.GetAwaiter().GetResult()

        $parts = [System.Collections.Generic.List[string]]::new()
        if (-not [string]::IsNullOrWhiteSpace($stdout)) {
            $parts.Add((Normalize-NativeText $stdout))
        }
        if (-not [string]::IsNullOrWhiteSpace($stderr)) {
            $parts.Add((Normalize-NativeText $stderr))
        }

        return [pscustomobject]@{
            ExitCode = $process.ExitCode
            Output = ($parts -join [Environment]::NewLine)
        }
    }
    finally {
        $process.Dispose()
    }
}

function Invoke-NativeStep {
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Command,
        [string[]]$Arguments = @(),
        [bool]$Fatal = $true,
        [string]$SeparateLog = "",
        [bool]$SeparateOnly = $false,
        [AllowEmptyString()][string]$WorkingDirectory = ""
    )

    Write-Step $Name
    $result = Invoke-CapturedProcess `
        -Command $Command `
        -Arguments $Arguments `
        -WorkingDirectory $WorkingDirectory

    if ($SeparateOnly -and -not [string]::IsNullOrWhiteSpace($SeparateLog)) {
        Write-LogLine "完整命令输出已写入：$SeparateLog"
    }
    else {
        Write-LogBlock -Text $result.Output
    }

    if (-not [string]::IsNullOrWhiteSpace($SeparateLog)) {
        [System.IO.File]::WriteAllText(
            $SeparateLog,
            (Normalize-NativeText $result.Output) + [Environment]::NewLine,
            $Utf8NoBom
        )
    }

    Write-LogLine "退出码：$($result.ExitCode)"

    if ($result.ExitCode -ne 0) {
        if ($Fatal) {
            throw "$Name 失败，退出码：$($result.ExitCode)。日志：$BuildLog"
        }
        $ValidationFailures.Add("$Name（退出码 $($result.ExitCode)）")
    }

}

function Write-VitestSummary {
    if (-not (Test-Path -LiteralPath $VitestLog)) {
        return
    }

    $content = Get-Content -LiteralPath $VitestLog -Raw -Encoding utf8
    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add("Gemini Nexus v5.1.0.3 Task 16 Vitest compact summary")
    $lines.Add("")

    $countMatches = [regex]::Matches(
        $content,
        '(?m)^\s*(?:Test Files|Tests|Start at|Duration)\s+.+$'
    )
    foreach ($match in $countMatches) {
        $lines.Add($match.Value.Trim())
    }

    $failureBlocks = [regex]::Matches(
        $content,
        '(?ms)^ FAIL\s+(?<name>.+?)(?=^ FAIL\s+|\z)'
    )

    if ($failureBlocks.Count -eq 0) {
        $lines.Add("")
        $lines.Add("No failed Vitest cases were detected.")
    }
    else {
        $lines.Add("")
        $lines.Add("Failed tests:")
        foreach ($block in $failureBlocks) {
            $blockText = $block.Value
            $firstLine = ($blockText -split "`n", 2)[0].Trim()
            $lines.Add("- $firstLine")

            $reason = [regex]::Match(
                $blockText,
                '(?m)^(?:AssertionError|Error):\s*.+$'
            )
            if ($reason.Success) {
                $lines.Add("  $($reason.Value.Trim())")
            }

            $location = [regex]::Match(
                $blockText,
                '(?m)^\s*❯\s+.+$'
            )
            if ($location.Success) {
                $lines.Add("  $($location.Value.Trim())")
            }
        }
    }

    [System.IO.File]::WriteAllLines($VitestSummary, $lines, $Utf8NoBom)
}

function Read-ExpectedHashFromSidecar {
    param([Parameter(Mandatory)][string]$ZipPath)

    $sidecarCandidates = @(
        "$ZipPath.sha256",
        [System.IO.Path]::ChangeExtension($ZipPath, ".zip.sha256")
    ) | Select-Object -Unique

    foreach ($candidate in $sidecarCandidates) {
        if (-not (Test-Path -LiteralPath $candidate)) {
            continue
        }

        $line = (Get-Content -LiteralPath $candidate -TotalCount 1 -Encoding utf8).Trim()
        if ($line -match '^(?<hash>[A-Fa-f0-9]{64})') {
            return $Matches.hash.ToLowerInvariant()
        }
    }

    return ""
}

function Write-FailureSummary {
    param([Parameter(Mandatory)][string]$FatalMessage)

    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add("Gemini Nexus v5.1.0.3 Task 16 validation failed.")
    $lines.Add("")
    if (-not [string]::IsNullOrWhiteSpace($FatalMessage)) {
        $lines.Add("Fatal error: $FatalMessage")
    }
    if ($ValidationFailures.Count -gt 0) {
        $lines.Add("Failed validation gates:")
        foreach ($failure in $ValidationFailures) {
            $lines.Add("- $failure")
        }
    }
    $lines.Add("")
    $lines.Add("No final extension ZIP is published when a validation gate fails.")
    $lines.Add("Build log: $BuildLog")
    $lines.Add("Vitest log: $VitestLog")
    $lines.Add("Vitest compact summary: $VitestSummary")
    if (Test-Path -LiteralPath $VitestSummary) {
        $lines.Add("")
        foreach ($summaryLine in (Get-Content -LiteralPath $VitestSummary -Encoding utf8)) {
            $lines.Add($summaryLine)
        }
    }
    [System.IO.File]::WriteAllLines($FailureSummary, $lines, $Utf8NoBom)
}

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
foreach ($path in @($BuildLog, $VitestLog, $VitestSummary, $FailureSummary, $ExtensionZip, $ExtensionHashFile)) {
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
}

[System.IO.File]::WriteAllLines(
    $BuildLog,
    @(
        "Gemini Nexus v5.1.0.3 Task 16 validation and packaging"
        "脚本修订：Task 16（综合回归、严格门禁与正式打包）"
        "开始时间：$(Get-Date -Format o)"
        "PowerShell：$($PSVersionTable.PSVersion)"
        "控制台编码：$([Console]::OutputEncoding.WebName)"
        "源码 ZIP：$SourceZip"
        "复用依赖参数：$ReuseNodeModulesFrom"
    ),
    $Utf8NoBom
)

try {
    Write-Step "检查源码 ZIP 与 SHA-256"
    if (-not (Test-Path -LiteralPath $SourceZip)) {
        throw "找不到源码 ZIP：$SourceZip"
    }

    if ([string]::IsNullOrWhiteSpace($ExpectedSourceHash)) {
        $ExpectedSourceHash = Read-ExpectedHashFromSidecar -ZipPath $SourceZip
    }
    if ([string]::IsNullOrWhiteSpace($ExpectedSourceHash) -and -not [string]::IsNullOrWhiteSpace($ExpectedReleaseSourceHash)) {
        $ExpectedSourceHash = $ExpectedReleaseSourceHash
        Write-LogLine "未找到 SHA-256 旁车文件，使用脚本内置的正式源码哈希。"
    }
    elseif ([string]::IsNullOrWhiteSpace($ExpectedSourceHash)) {
        Write-LogLine "未提供 SHA-256 旁车文件或预期哈希，仅记录实际哈希。"
    }

    $actualSourceHash = (Get-FileHash -LiteralPath $SourceZip -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-LogLine "实际源码 SHA-256：$actualSourceHash"

    if (-not [string]::IsNullOrWhiteSpace($ExpectedSourceHash)) {
        $ExpectedSourceHash = $ExpectedSourceHash.Trim().ToLowerInvariant()
        Write-LogLine "预期源码 SHA-256：$ExpectedSourceHash"
        if ($actualSourceHash -ne $ExpectedSourceHash) {
            throw "源码 ZIP SHA-256 不一致，请重新下载。"
        }
        Write-LogLine "源码 SHA-256 校验通过。"
    }
    $script:NodeCommand = Resolve-NativeCommand -Candidates @("node.exe", "node")
    $npmLauncher = Resolve-NativeCommand -Candidates @("npm.cmd", "npm")
    $script:NpmCliScript = Resolve-NpmCliScript `
        -NodeCommand $script:NodeCommand `
        -NpmCommand $npmLauncher

    Invoke-NativeStep `
        -Name "检查 Node.js" `
        -Command $script:NodeCommand `
        -Arguments @("--version") `
        -WorkingDirectory $OutputDirectory
    Invoke-NpmStep `
        -Name "检查 npm" `
        -Arguments @("--version") `
        -WorkingDirectory $OutputDirectory
    Write-LogLine "npm-cli.js：$script:NpmCliScript"

    Write-Step "解压干净源码"
    Remove-Item -LiteralPath $WorkRoot -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null
    Expand-Archive -LiteralPath $SourceZip -DestinationPath $WorkRoot -Force

    if (-not (Test-Path -LiteralPath (Join-Path $Project "package.json"))) {
        throw "解压后没有找到 package.json：$Project"
    }

    Set-Location $Project

    Write-Step "验证源码版本"
    $packageJson = Get-Content ".\package.json" -Raw -Encoding utf8 | ConvertFrom-Json
    $manifestJson = Get-Content ".\manifest.json" -Raw -Encoding utf8 | ConvertFrom-Json

    if ($packageJson.version -ne $ExpectedPackageVersion) {
        throw "package.json 版本错误：$($packageJson.version)"
    }
    if ($manifestJson.version -ne $ExpectedExtensionVersion) {
        throw "manifest.json 版本错误：$($manifestJson.version)"
    }
    if ($manifestJson.version_name -ne $ExpectedExtensionVersion) {
        throw "manifest.json version_name 错误：$($manifestJson.version_name)"
    }

    Write-LogLine "npm 源码版本：$($packageJson.version)"
    Write-LogLine "扩展版本：$($manifestJson.version)"

    Write-Step "清理旧依赖与构建结果"
    Remove-Item ".\node_modules" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item ".\dist" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item ".\artifacts" -Recurse -Force -ErrorAction SilentlyContinue

    Invoke-NativeStep -Name "Task 14 响应式布局回归" -Command $script:NodeCommand -Arguments @("scripts/task14-responsive-check.mjs")
    Invoke-NativeStep -Name "Task 15 统一菜单回归" -Command $script:NodeCommand -Arguments @("scripts/task15-composer-menu-check.mjs")
    Invoke-NativeStep -Name "Task 16 发布就绪检查" -Command $script:NodeCommand -Arguments @("scripts/task16-release-check.mjs")
    Invoke-NativeStep -Name "最终综合回归冒烟检查" -Command $script:NodeCommand -Arguments @("scripts/final-regression-check.mjs")

    $dependencyCandidates = [System.Collections.Generic.List[string]]::new()
    if (-not [string]::IsNullOrWhiteSpace($ReuseNodeModulesFrom)) {
        $dependencyCandidates.Add([System.IO.Path]::GetFullPath($ReuseNodeModulesFrom))
    }
    foreach ($relativeCandidate in @(
        "Gemini-Nexus-v5.1.0.2-page-context-refresh-build\Gemini-Nexus-main\node_modules",
        "Gemini-Nexus-v5.1.0.2-task13-build\Gemini-Nexus-main\node_modules",
        "Gemini-Nexus-v5.1.0.2-task14-build\Gemini-Nexus-main\node_modules",
        "Gemini-Nexus-v5.1.0.2-task15-build\Gemini-Nexus-main\node_modules"
    )) {
        $dependencyCandidates.Add((Join-Path $OutputDirectory $relativeCandidate))
    }

    $reusedDependencyDirectory = ""
    foreach ($candidate in ($dependencyCandidates | Select-Object -Unique)) {
        if (
            (Test-Path -LiteralPath (Join-Path $candidate ".bin\vitest.cmd") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $candidate ".bin\vite.cmd") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $candidate ".bin\prettier.cmd") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $candidate ".bin\knip.cmd") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $candidate "typescript\bin\tsc") -PathType Leaf)
        ) {
            $reusedDependencyDirectory = [System.IO.Path]::GetFullPath($candidate)
            break
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($reusedDependencyDirectory)) {
        Write-Step "复用已验证的本地依赖"
        Write-LogLine "依赖目录：$reusedDependencyDirectory"
        New-Item -ItemType Junction -Path (Join-Path $Project "node_modules") -Target $reusedDependencyDirectory | Out-Null
    }
    else {
        Invoke-NpmStep -Name "检查 npm 缓存" -Arguments @("cache", "verify")
        Invoke-NpmStep -Name "严格安装依赖 npm ci" -Arguments @(
            "ci", "--registry=https://registry.npmjs.org/", "--fetch-retries=2", "--fetch-retry-mintimeout=1000", "--fetch-retry-maxtimeout=5000"
        )
    }

    Invoke-NpmStep -Name "Prettier 自动格式化" -Arguments @("run", "format")
    Invoke-NpmStep -Name "Prettier 格式复查" -Arguments @("run", "format:check")
    Invoke-NpmStep -Name "npm 最终综合回归冒烟检查" -Arguments @("run", "check:final")

    Write-Step "全部 JavaScript 与 MJS 语法检查"
    $scriptFiles = Get-ChildItem -Path $Project -Recurse -File |
        Where-Object {
            $_.Extension -in @(".js", ".mjs") -and
            $_.FullName -notmatch "\\node_modules\\" -and
            $_.FullName -notmatch "\\dist\\" -and
            $_.FullName -notmatch "\\artifacts\\"
        }

    foreach ($file in $scriptFiles) {
        $syntaxResult = Invoke-CapturedProcess -Command $script:NodeCommand -Arguments @("--check", $file.FullName)
        if ($syntaxResult.ExitCode -ne 0) {
            Write-LogBlock -Text $syntaxResult.Output
            throw "JavaScript 语法检查失败：$($file.FullName)"
        }
    }
    Write-LogLine "语法检查通过：$($scriptFiles.Count) 个文件"

    Invoke-NpmStep -Name "Vite 生产构建" -Arguments @("run", "build")
    Invoke-NpmStep -Name "TypeScript 类型检查" -Arguments @(
        "exec", "tsc", "--", "--noEmit"
    ) -Fatal $false
    Invoke-NpmStep -Name "Knip 未使用代码检查" -Arguments @(
        "run", "lint:unused"
    ) -Fatal $false
    Invoke-NpmStep -Name "Vitest 全量测试" -Arguments @(
        "run", "test", "--", "--reporter=default", "--color=false"
    ) -Fatal $false -SeparateLog $VitestLog -SeparateOnly $true
    Write-VitestSummary
    Write-LogLine "Vitest 紧凑摘要：$VitestSummary"

    if (
        -not [string]::IsNullOrWhiteSpace($GeminiWebHtml) -or
        -not [string]::IsNullOrWhiteSpace($GeminiWebScript)
    ) {
        $driftArguments = [System.Collections.Generic.List[string]]::new()
        $driftArguments.Add("run")
        $driftArguments.Add("check:gemini-web")
        $driftArguments.Add("--")
        if (-not [string]::IsNullOrWhiteSpace($GeminiWebHtml)) {
            $driftArguments.Add("--html")
            $driftArguments.Add([System.IO.Path]::GetFullPath($GeminiWebHtml))
        }
        if (-not [string]::IsNullOrWhiteSpace($GeminiWebScript)) {
            $driftArguments.Add("--script")
            $driftArguments.Add([System.IO.Path]::GetFullPath($GeminiWebScript))
        }
        Invoke-NpmStep -Name "Gemini Web 逆向契约漂移检查" `
            -Arguments $driftArguments.ToArray() `
            -Fatal $false
    }
    else {
        Write-Step "Gemini Web 逆向契约漂移检查"
        Write-LogLine "未提供 Gemini Web HTML/脚本快照，本次跳过在线协议漂移检查；离线单元测试仍包含在 Vitest 中。"
    }

    if ($ValidationFailures.Count -gt 0) {
        Write-Step "验证门禁未通过"
        foreach ($failure in $ValidationFailures) {
            Write-LogLine "FAILED $failure"
        }
        throw "存在 $($ValidationFailures.Count) 个未通过的验证门禁，已停止正式扩展打包。"
    }

    Remove-Item ".\artifacts" -Recurse -Force -ErrorAction SilentlyContinue
    Invoke-NpmStep -Name "构建规范 Chrome 扩展" -Arguments @(
        "run", "package:extension"
    )

    Write-Step "验证扩展构建结果"
    $builtManifestPath = Join-Path $ExtensionDirectory "manifest.json"
    $buildInfoPath = Join-Path $ExtensionDirectory "build-info.json"

    if (-not (Test-Path -LiteralPath $builtManifestPath)) {
        throw "构建目录缺少 manifest.json：$builtManifestPath"
    }
    if (-not (Test-Path -LiteralPath $buildInfoPath)) {
        throw "构建目录缺少 build-info.json：$buildInfoPath"
    }

    $builtManifest = Get-Content $builtManifestPath -Raw -Encoding utf8 | ConvertFrom-Json
    $buildInfo = Get-Content $buildInfoPath -Raw -Encoding utf8 | ConvertFrom-Json

    if ($builtManifest.version -ne $ExpectedExtensionVersion) {
        throw "构建后的扩展版本错误：$($builtManifest.version)"
    }
    if ($builtManifest.version_name -ne $ExpectedExtensionVersion) {
        throw "构建后的显示版本错误：$($builtManifest.version_name)"
    }
    if ($buildInfo.extensionVersion -ne $ExpectedExtensionVersion) {
        throw "build-info 扩展版本错误：$($buildInfo.extensionVersion)"
    }
    if ($buildInfo.sourceVersion -ne $ExpectedPackageVersion) {
        throw "build-info 源码版本错误：$($buildInfo.sourceVersion)"
    }
    Write-LogLine "构建版本验证通过。"

    Write-Step "打包可安装扩展 ZIP"
    Compress-Archive -Path (Join-Path $ExtensionDirectory "*") `
        -DestinationPath $ExtensionZip `
        -CompressionLevel Optimal `
        -Force

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($ExtensionZip)
    try {
        $entryNames = @($archive.Entries | ForEach-Object FullName)
        if ($entryNames -notcontains "manifest.json") {
            throw "扩展 ZIP 根目录没有 manifest.json。"
        }
        if ($entryNames -notcontains "build-info.json") {
            throw "扩展 ZIP 根目录没有 build-info.json。"
        }
        $nestedManifest = @($entryNames | Where-Object { $_ -match "/manifest\.json$" })
        if ($nestedManifest.Count -gt 0) {
            throw "扩展 ZIP 中存在嵌套 manifest.json：$($nestedManifest -join ', ')"
        }
    }
    finally {
        $archive.Dispose()
    }

    $extensionHash = (Get-FileHash -LiteralPath $ExtensionZip -Algorithm SHA256).Hash.ToLowerInvariant()
    [System.IO.File]::WriteAllText(
        $ExtensionHashFile,
        "$extensionHash  $([System.IO.Path]::GetFileName($ExtensionZip))$([Environment]::NewLine)",
        [System.Text.Encoding]::ASCII
    )

    Write-Step "最终结果"
    Write-LogLine "全部验证通过。"
    Write-LogLine "扩展目录：$ExtensionDirectory"
    Write-LogLine "扩展 ZIP：$ExtensionZip"
    Write-LogLine "扩展 ZIP SHA-256：$extensionHash"
    Write-LogLine "扩展哈希文件：$ExtensionHashFile"
    Write-LogLine "构建日志：$BuildLog"
    Write-LogLine "Vitest 日志：$VitestLog"
    Write-LogLine "Vitest 紧凑摘要：$VitestSummary"

    [Console]::WriteLine("")
    [Console]::WriteLine("全部验证通过，规范扩展 ZIP 已生成。")
    [Console]::WriteLine($ExtensionZip)
    exit 0
}
catch {
    $message = $_.Exception.Message
    Write-LogLine ""
    Write-LogLine "FATAL: $($_.Exception.ToString())"
    Write-FailureSummary -FatalMessage $message
    Remove-Item -LiteralPath $ExtensionZip -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $ExtensionHashFile -Force -ErrorAction SilentlyContinue

    [Console]::WriteLine("")
    [Console]::WriteLine("构建流程未通过：$message")
    [Console]::WriteLine("构建日志：$BuildLog")
    if (Test-Path -LiteralPath $VitestLog) {
        [Console]::WriteLine("Vitest 日志：$VitestLog")
    }
    if (Test-Path -LiteralPath $VitestSummary) {
        [Console]::WriteLine("Vitest 紧凑摘要：$VitestSummary")
    }
    [Console]::WriteLine("失败摘要：$FailureSummary")
    exit 1
}
