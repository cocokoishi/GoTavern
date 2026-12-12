# GoTavern release installer for Windows.
# Downloads a prebuilt GitHub Release asset. It never installs Go/Node or compiles source.

[CmdletBinding()]
param(
    # THE DEFAULT IS THE CALLER'S CURRENT WORKING DIRECTORY, and it is deliberately NOT $PSScriptRoot.
    #
    # A user who runs this in the directory they want GoTavern in -- `cd D:\Apps\GoTavern` then
    # `.\install.ps1 -Version v0.1.0-alpha.8` -- must get GoTavern THERE, not in $HOME\GoTavern and not
    # beside the script. The two differ whenever the script is invoked by path from somewhere else
    # (`C:\Tools\install.ps1` run from `D:\Target` means `D:\Target`), so the value has to come from
    # `Get-Location`, which is evaluated in the caller's session before this script runs.
    #
    # `-InstallDir` still overrides it, for anyone laying several installs out deliberately.
    [string]$InstallDir = (Get-Location).Path,
    [string]$Version = 'latest'
)

$ErrorActionPreference = 'Stop'
$Repo = 'cocokoishi/GoTavern'

# WINDOWS POWERSHELL 5.1 MAKES A LARGE DOWNLOAD PATHOLOGICALLY SLOW WHEN THE PROGRESS BAR IS ENABLED, and 5.1 is the
# default shell on Windows 10/11 -- the path a normal user takes. Measured on this repository's Windows host on
# 2026-10-31: the 57.8 MB windows/amd64 archive downloads in 2.3 s with `$ProgressPreference='SilentlyContinue'`, and
# an install attempt with the default progress rendering was still making no visible progress after more than five
# minutes (it wrote zero bytes of the archive). PowerShell 7, which the CI runners default to, does not show the same
# cost, which is why the published-release smoke now runs this installer under `powershell.exe` explicitly instead of
# trusting the runner's default shell. Script scope only: the caller's preference is not modified after the script
# returns, because a normal script invocation runs in its own scope.
$ProgressPreference = 'SilentlyContinue'

# Resolve targets relative to the caller's PowerShell location, even when the process
# working directory differs after Set-Location. A new destination need not exist.
if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = (Get-Location).Path }
$currentLocation = Get-Location
if ($currentLocation.Provider.Name -ne 'FileSystem') {
    throw "The current PowerShell location ($($currentLocation.Provider.Name):$($currentLocation.Path)) is not a filesystem directory, so there is no directory to install into. Run the installer from a filesystem location, or pass -InstallDir <path>."
}
$targetProvider = $null
$targetDrive = $null
$InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath(
    $InstallDir, [ref]$targetProvider, [ref]$targetDrive)
if ($targetProvider.Name -ne 'FileSystem') {
    throw 'InstallDir must be a filesystem path.'
}

try {
    $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
} catch {
    $arch = $env:PROCESSOR_ARCHITECTURE.ToLowerInvariant()
}

switch ($arch) {
    'x64'   { $releaseArch = 'amd64' }
    'amd64' { $releaseArch = 'amd64' }
    'arm64' { $releaseArch = 'arm64' }
    default {
        throw "Unsupported Windows architecture: $arch. Download a supported release archive manually."
    }
}

$asset = "gotavern-windows-$releaseArch.zip"
if ($Version -eq 'latest') {
    $defaultBaseUrl = "https://github.com/$Repo/releases/latest/download"
    $releaseLabel = 'latest stable'
} else {
    $defaultBaseUrl = "https://github.com/$Repo/releases/download/$Version"
    $releaseLabel = $Version
}

# MIRROR / AIR-GAPPED INSTALL (docs/INSTALLATION.md section 3.1), the same seam install.sh has: when
# GOTAVERN_RELEASES_BASE_URL is set it REPLACES the computed base URL for BOTH forms, so a mirror must
# serve `<base>/latest/download/` and `<base>/<tag>/` with the canonical asset names and a
# `checksums.txt` in sha256sum format. Checksum verification below stays mandatory and has no bypass.
# `Invoke-WebRequest` has NO --https-only equivalent -- plain http already works -- so unlike install.sh
# there is no flag to drop here; that is stated rather than invented.
$mirrorBaseUrl = $env:GOTAVERN_RELEASES_BASE_URL
if ($mirrorBaseUrl) {
    # THE VARIABLE IS THE RELEASES ROOT, NOT THE FINAL BASE URL (the same contract as install.sh).
    #
    # Assigning the root directly asked a mirror for `<root>/checksums.txt`, which no mirror serves:
    # the documented layout is `<root>/latest/download/` and `<root>/<tag>/`. install.sh carried the
    # same defect until the qualification job ran the installer for the first time and reported
    # "no usable GoTavern qual-a release metadata was found"; the fix is recorded in both files so the
    # next reader does not reintroduce it from the other one.
    if ($Version -eq 'latest') {
        $baseUrl = "$($mirrorBaseUrl.TrimEnd('/'))/latest/download"
    } else {
        $baseUrl = "$($mirrorBaseUrl.TrimEnd('/'))/$Version"
    }
} else {
    $baseUrl = $defaultBaseUrl
}

$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("gotavern-install-" + [Guid]::NewGuid().ToString('N'))
$archive = Join-Path $tempRoot $asset
$checksums = Join-Path $tempRoot 'checksums.txt'
$extracted = Join-Path $tempRoot 'extracted'

New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
New-Item -ItemType Directory -Path $extracted -Force | Out-Null

try {
    Write-Host 'GoTavern installer'
    Write-Host "  release: $releaseLabel"
    Write-Host "  target:  windows/$releaseArch"
    Write-Host "  dir:     $InstallDir"
    Write-Host

    Write-Host 'Downloading checksums...'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/checksums.txt" -OutFile $checksums
    } catch {
        throw "No usable GoTavern $releaseLabel release metadata was found. The project may not have published its first prebuilt release yet, or the tag is invalid. This installer will not fall back to compiling source. Original error: $($_.Exception.Message)"
    }

    Write-Host "Downloading $asset..."
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/$asset" -OutFile $archive
    } catch {
        throw "Release asset $asset is unavailable for $releaseLabel. This installer will not fall back to compiling source. Original error: $($_.Exception.Message)"
    }

    $expected = $null
    foreach ($line in Get-Content -LiteralPath $checksums) {
        if ($line -match '^([0-9A-Fa-f]{64})\s+\*?(.+)$' -and $Matches[2].Trim() -eq $asset) {
            $expected = $Matches[1].ToLowerInvariant()
            break
        }
    }
    if (-not $expected) {
        throw "checksums.txt does not contain an entry for $asset"
    }

    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
    if ($actual -ne $expected) {
        throw "SHA-256 verification failed for $asset. Expected $expected, got $actual."
    }
    Write-Host 'Checksum verified.'

    Expand-Archive -LiteralPath $archive -DestinationPath $extracted -Force
    $sourceExe = Join-Path $extracted 'gotavern.exe'
    if (-not (Test-Path -LiteralPath $sourceExe -PathType Leaf)) {
        throw 'Release archive is missing gotavern.exe at archive root.'
    }
    # src/tokenizers/ is REQUIRED, for the same reason as in install.sh: cmd/gotavern reads it from
    # <InstallRoot>/src/tokenizers and `gotavern assets verify` hashes that directory on disk, so without it
    # the tokenizer routes silently fall back to guesstimates. This installer used to omit the tree entirely.
    #
    # THE PATH IS src/tokenizers BECAUSE THAT IS THE PINNED LAYOUT: upstream reads these files server-side by a
    # relative path (`new SentencePieceTokenizer('src/tokenizers/llama.model')`,
    # src/endpoints/tokenizers.js:251-254). An installation made by release v0.1.0-alpha.1 has them at
    # tokenizers/ instead, and the runtime still falls back to that path, so an existing tree is left alone.
    $sourceTokenizers = Join-Path $extracted 'src/tokenizers'
    if (-not (Test-Path -LiteralPath $sourceTokenizers -PathType Container)) {
        throw 'Release archive is missing src/tokenizers/. GoTavern needs that directory beside the binary; without it tokenizer counts silently fall back.'
    }

    $targetExe = Join-Path $InstallDir 'gotavern.exe'
    $newExe = Join-Path $InstallDir ('.gotavern.new.' + [Guid]::NewGuid().ToString('N') + '.exe')
    $srcDirectory = Join-Path $InstallDir 'src'
    $tokenizersTarget = Join-Path $srcDirectory 'tokenizers'
    # A folder named gotavern.exe or an ordinary file at src/tokenizers
    # is not an old payload. Do not move it to a backup that cleanup removes.
    if ((Test-Path -LiteralPath $targetExe) -and -not (Test-Path -LiteralPath $targetExe -PathType Leaf)) {
        throw "Binary install target is not a file: $targetExe"
    }
    if ((Test-Path -LiteralPath $tokenizersTarget) -and -not (Test-Path -LiteralPath $tokenizersTarget -PathType Container)) {
        throw "Tokenizer install target is not a directory: $tokenizersTarget"
    }

    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    New-Item -ItemType Directory -Path $srcDirectory -Force | Out-Null
    $tokenizersNew = Join-Path $srcDirectory ('.tokenizers.new.' + [Guid]::NewGuid().ToString('N'))
    $tokenizersOld = Join-Path $srcDirectory ('.tokenizers.old.' + [Guid]::NewGuid().ToString('N'))
    $oldExe = Join-Path $InstallDir ('.gotavern.old.' + [Guid]::NewGuid().ToString('N') + '.exe')
    $savedTokens = $false
    $installedTokens = $false
    $savedExe = $false

    # The executable and the tokenizer tree form one payload. Copy both to their
    # destination filesystem before moving either live component or a launcher.
    try {
        Copy-Item -LiteralPath $sourceExe -Destination $newExe -Force
        Copy-Item -LiteralPath $sourceTokenizers -Destination $tokenizersNew -Recurse -Force

        try {
            # Windows can sometimes rename an in-use executable. Keep the installer's
            # existing refusal to replace a running binary rather than moving it aside.
            if (Test-Path -LiteralPath $targetExe -PathType Leaf) {
                $probe = [IO.File]::Open($targetExe, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
                $probe.Dispose()
            }
            if (Test-Path -LiteralPath $tokenizersTarget) {
                Move-Item -LiteralPath $tokenizersTarget -Destination $tokenizersOld
                $savedTokens = $true
            }
            Move-Item -LiteralPath $tokenizersNew -Destination $tokenizersTarget
            $installedTokens = $true
            if (Test-Path -LiteralPath $targetExe) {
                Move-Item -LiteralPath $targetExe -Destination $oldExe
                $savedExe = $true
            }
            Move-Item -LiteralPath $newExe -Destination $targetExe
        } catch {
            $activationError = $_.Exception.Message
            # Restore components independently. Never delete a backup when recovery
            # itself fails; the warning names the path for manual recovery.
            if ($savedExe) {
                try { Move-Item -LiteralPath $oldExe -Destination $targetExe }
                catch { Write-Warning "Could not restore the original executable from ${oldExe}: $($_.Exception.Message)" }
            }
            try {
                if ($installedTokens) { Move-Item -LiteralPath $tokenizersTarget -Destination $tokenizersNew }
                if ($savedTokens) { Move-Item -LiteralPath $tokenizersOld -Destination $tokenizersTarget }
            } catch {
                Write-Warning "Could not restore the tokenizer layout at ${tokenizersTarget}. Check ${tokenizersOld}: $($_.Exception.Message)"
            }
            throw "Could not replace $targetExe or its tokenizers. If GoTavern is currently running, stop it and re-run the installer. Original error: $activationError"
        }
        if ($savedExe) { Remove-Item -LiteralPath $oldExe -Force }
        if ($savedTokens) { Remove-Item -LiteralPath $tokenizersOld -Recurse -Force }
    } finally {
        Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $tokenizersNew -Recurse -Force -ErrorAction SilentlyContinue
    }

    $launcher = @'
@echo off
setlocal
cd /d "%~dp0"
"%~dp0gotavern.exe" %*
'@
    # Keep operator-owned launchers available for hand-back to Node. Reuse an
    # exact previously generated launcher without rewriting it; do not follow links.
    $startPath = $targetExe
    $canonicalLauncher = $launcher.Replace("`r`n", "`n").TrimEnd([char[]]"`r`n")
    $launcherBytes = [Text.Encoding]::ASCII.GetBytes($canonicalLauncher.Replace("`n", "`r`n") + "`r`n")
    foreach ($launcherName in @('Start.cmd', 'Start-GoTavern.cmd')) {
        $existing = @(Get-ChildItem -LiteralPath $InstallDir -Force |
            Where-Object { $_.Name -ieq $launcherName })
        if ($existing.Count -gt 0) {
            if ($existing.Count -eq 1 -and $existing[0] -is [IO.FileInfo] -and
                -not ($existing[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -and $existing[0].Length -le 512) {
                $old = [IO.File]::ReadAllText($existing[0].FullName).Replace("`r`n", "`n").TrimEnd([char[]]"`r`n")
                if ($old -ceq $canonicalLauncher) {
                    $startPath = $existing[0].FullName
                    break
                }
            }
            continue
        }

        $launcherPath = Join-Path $InstallDir $launcherName
        # CreateNew refuses an existing file even if it appeared after the listing.
        $stream = [IO.File]::Open($launcherPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try {
            $stream.Write($launcherBytes, 0, $launcherBytes.Length)
        } finally {
            $stream.Dispose()
        }
        $startPath = $launcherPath
        break
    }

    foreach ($name in @('LICENSE', 'THIRD_PARTY_NOTICES.txt', 'BUILD-INFO.txt')) {
        $source = Join-Path $extracted $name
        if (Test-Path -LiteralPath $source -PathType Leaf) {
            Copy-Item -LiteralPath $source -Destination (Join-Path $InstallDir $name) -Force
        }
    }

    # THE SUMMARY NAMES THE THREE THINGS A USER NEEDS: what was installed, WHERE it went, and how to start
    # it. The directory is printed as an absolute path, because the default is the caller's working directory
    # and "installed successfully" without a location leaves the user hunting for it.
    $displayVersion = 'latest stable release'
    if ($Version -ne 'latest') { $displayVersion = $Version }
    Write-Host
    Write-Host "GoTavern $displayVersion installed successfully."
    Write-Host
    Write-Host 'Install directory:'
    Write-Host "  $InstallDir"
    Write-Host
    Write-Host 'Start GoTavern with:'
    Write-Host "  $startPath"

    # RUNTIME STATE IS NAMED, NOT SUMMARISED. "Existing runtime state was preserved" makes a reader check
    # the installer's code to learn what that means; naming the files that were found is the answer.
    $runtimeState = @()
    if (Test-Path -LiteralPath (Join-Path $InstallDir 'config.yaml') -PathType Leaf) { $runtimeState += 'config.yaml' }
    if (Test-Path -LiteralPath (Join-Path $InstallDir 'data') -PathType Container) { $runtimeState += 'data/' }
    Write-Host
    if ($runtimeState.Count -gt 0) {
        Write-Host ("Existing {0} preserved." -f ($runtimeState -join ' and '))
    } else {
        Write-Host 'No runtime state exists yet. The first server start will initialize the pinned SillyTavern-compatible defaults.'
    }
} finally {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}
