# Run with pwsh or Windows PowerShell 5.1. No network, admin access or installed GoTavern required.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$installer = Join-Path (Split-Path $PSScriptRoot -Parent) 'install.ps1'
$work = Join-Path ([IO.Path]::GetTempPath()) ('gotavern-test-win-staging-' + [Guid]::NewGuid().ToString('N'))
$fixture = Join-Path $work 'fixture'
$prefix = Join-Path $work 'install'
$failure = $null
$oldMirror = $env:GOTAVERN_RELEASES_BASE_URL
$releases = @{}
$requests = New-Object 'System.Collections.Generic.List[string]'
function Assert-True($actual, [string]$message) { if (-not $actual) { throw $message } }
function Put-Text([string]$file, [string]$text) { [IO.File]::WriteAllText($file, $text) }

# Exercise the real extraction, checksum and activation logic on a valid small archive.
# Only the download transport and one selected I/O failure are test doubles.
function Invoke-WebRequest([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile) {
    $url = [Uri]$Uri
    $tag = $url.Segments[-2].TrimEnd('/')
    $base = $url.Segments[-1]
    if ($url.GetLeftPart([UriPartial]::Path) -cne "$env:GOTAVERN_RELEASES_BASE_URL/$tag/$base" -or
        -not $releases.ContainsKey($tag)) { throw "Unexpected fixture URL: $Uri" }
    $requests.Add("$tag/$base")
    $release = $releases[$tag]
    if ($base -eq 'checksums.txt') {
        Put-Text $OutFile ("$($release.Hash)  gotavern-windows-amd64.zip" + [Environment]::NewLine +
                           "$($release.Hash)  gotavern-windows-arm64.zip" + [Environment]::NewLine)
    } elseif ($base -in @('gotavern-windows-amd64.zip','gotavern-windows-arm64.zip')) {
        [IO.File]::Copy($release.Zip, $OutFile)
    } else { throw "Unexpected download: $Uri" }
}
function Copy-Item([string]$LiteralPath, [string]$Destination, [switch]$Recurse, [switch]$Force) {
    if ($failure -eq 'staging' -and $Recurse -and [IO.Path]::GetFileName($Destination) -like '.tokenizers.new.*') {
        [IO.Directory]::CreateDirectory($Destination) | Out-Null
        Put-Text (Join-Path $Destination 'partial.model') 'partial copy'
        throw [IO.IOException]::new('simulated insufficient space while staging tokenizers')
    }
    Microsoft.PowerShell.Management\Copy-Item @PSBoundParameters
}
function Move-Item([string]$LiteralPath, [string]$Destination, [switch]$Force) {
    if ($failure -eq 'activation' -and [IO.Path]::GetFileName($LiteralPath) -like '.gotavern.new.*' -and
        [IO.Path]::GetFileName($Destination) -eq 'gotavern.exe') {
        throw [IO.IOException]::new('simulated unavailable binary destination')
    }
    Microsoft.PowerShell.Management\Move-Item @PSBoundParameters
}
function Check-Old {
    foreach ($pair in @(@('gotavern.exe','old exe'),@('src/tokenizers/old.model','old tokens'),
                          @('config.yaml','original config'),@('Start.cmd','original Node launcher'),
                          @('data/settings.json','original data'))) {
        Assert-True ([IO.File]::ReadAllText((Join-Path $prefix $pair[0])) -ceq $pair[1]) "Changed $($pair[0])"
    }
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $prefix 'src/tokenizers/new.model'))) 'Unexpected new tokenizer in old installation'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $prefix 'Start-GoTavern.cmd'))) 'A failed upgrade created a launcher'
    Check-NoStaging
}
function Check-NoStaging {
    $left = @(Get-ChildItem -LiteralPath $prefix -Force -Recurse |
        Where-Object { $_.Name -match '^\.(gotavern|tokenizers)\.(old|new)\.' })
    Assert-True ($left.Count -eq 0) "Transient install paths left: $($left.Name -join ', ')"
}
try {
    [IO.Directory]::CreateDirectory((Join-Path $fixture 'src/tokenizers')) | Out-Null
    [IO.Directory]::CreateDirectory((Join-Path $prefix 'src/tokenizers')) | Out-Null
    [IO.Directory]::CreateDirectory((Join-Path $prefix 'data')) | Out-Null
    Put-Text (Join-Path $fixture 'gotavern.exe') 'new exe'
    Put-Text (Join-Path $fixture 'src/tokenizers/new.model') 'new tokens'
    Put-Text (Join-Path $prefix 'gotavern.exe') 'old exe'
    Put-Text (Join-Path $prefix 'src/tokenizers/old.model') 'old tokens'
    Put-Text (Join-Path $prefix 'config.yaml') 'original config'
    Put-Text (Join-Path $prefix 'data/settings.json') 'original data'
    Put-Text (Join-Path $prefix 'Start.cmd') 'original Node launcher'
    $zip = Join-Path $work 'valid-release.zip'
    Compress-Archive -Path (Join-Path $fixture '*') -DestinationPath $zip
    $releases['staging-rehearsal'] = @{ Zip = $zip; Hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash }
    $oldFixture = Join-Path $work 'old-fixture'
    [IO.Directory]::CreateDirectory((Join-Path $oldFixture 'src/tokenizers')) | Out-Null
    Put-Text (Join-Path $oldFixture 'gotavern.exe') 'old exe'
    Put-Text (Join-Path $oldFixture 'src/tokenizers/old.model') 'old tokens'
    $oldZip = Join-Path $work 'old-release.zip'
    Compress-Archive -Path (Join-Path $oldFixture '*') -DestinationPath $oldZip
    $releases['previous-rehearsal'] = @{ Zip = $oldZip; Hash = (Get-FileHash -LiteralPath $oldZip -Algorithm SHA256).Hash }
    $env:GOTAVERN_RELEASES_BASE_URL = 'http://127.0.0.1/unused-local-fixture'
    foreach ($mode in @('staging','activation')) {
        $failure = $mode
        $message = $null
        try { & $installer -InstallDir $prefix -Version 'staging-rehearsal' }
        catch { $message = $_.Exception.Message }
        Assert-True ($message -like '*simulated*') "Did not observe the expected $mode failure: $message"
        Check-Old
        Write-Output "PASS: $mode failure leaves complete prior payload, config, data and Node launcher intact"
    }
    $failure = $null
    # Set-Location changes the PowerShell location, not necessarily the process CWD.
    # Isolate both sides: even the unfixed installer only writes to the test's own tree.
    $shellRoot = Join-Path $work 'caller location'
    $processRoot = Join-Path $work 'process location'
    [IO.Directory]::CreateDirectory($shellRoot) | Out-Null
    [IO.Directory]::CreateDirectory($processRoot) | Out-Null
    $beforeCwd = [Environment]::CurrentDirectory
    $relative = Join-Path 'nested folder' 'ordinary install'
    Push-Location -LiteralPath $shellRoot
    try {
        [Environment]::CurrentDirectory = $processRoot
        & $installer -InstallDir $relative -Version 'staging-rehearsal'
        $intended = Join-Path $shellRoot $relative
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $processRoot $relative))) 'Relative install wrote to the process directory'
        Assert-True ([IO.File]::ReadAllText((Join-Path $intended 'gotavern.exe')) -ceq 'new exe') 'Relative install missed caller location'
        Assert-True ([IO.File]::ReadAllText((Join-Path $intended 'src/tokenizers/new.model')) -ceq 'new tokens') 'Relative tokenizer target mismatch'
    } finally {
        [Environment]::CurrentDirectory = $beforeCwd
        Pop-Location
    }
    Write-Output 'PASS: relative install uses the caller PowerShell location, not the process directory'
    # Exercise a real .NET exclusive file lock; no native Windows process is needed.
    $lock = [IO.File]::Open((Join-Path $prefix 'gotavern.exe'), [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    $message = $null
    try {
        try { & $installer -InstallDir $prefix -Version 'staging-rehearsal' }
        catch { $message = $_.Exception.Message }
    } finally { $lock.Dispose() }
    Assert-True ($message -like '*currently running*') "Locked executable not refused: $message"
    Check-Old
    Write-Output 'PASS: exclusive file lock leaves the complete prior payload intact'

    $requests.Clear()
    & $installer -InstallDir $prefix -Version 'staging-rehearsal'
    Assert-True ([IO.File]::ReadAllText((Join-Path $prefix 'gotavern.exe')) -ceq 'new exe') 'Retry did not install executable'
    Assert-True ([IO.File]::ReadAllText((Join-Path $prefix 'src/tokenizers/new.model')) -ceq 'new tokens') 'Retry did not install tokens'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $prefix 'src/tokenizers/old.model'))) 'Retry left an old tokenizer'
    foreach ($pair in @(@('config.yaml','original config'),@('data/settings.json','original data'),@('Start.cmd','original Node launcher'))) {
        Assert-True ([IO.File]::ReadAllText((Join-Path $prefix $pair[0])) -ceq $pair[1]) "Retry changed $($pair[0])"
    }
    Assert-True (Test-Path -LiteralPath (Join-Path $prefix 'Start-GoTavern.cmd') -PathType Leaf) 'Retry did not install separate Go launcher'
    Check-NoStaging
    Write-Output 'PASS: retry installs both payload components and preserves user files'

    # A user explicitly selects the prior version after editing the upgraded installation.
    # Replace application files only; do not rewind user files or the stock Node launcher.
    Put-Text (Join-Path $prefix 'config.yaml') "extraSetting: retained`r`n"
    Put-Text (Join-Path $prefix 'data/settings.json') '{"theme":"edited after upgrade"}'
    [IO.Directory]::CreateDirectory((Join-Path $prefix 'data/chats')) | Out-Null
    Put-Text (Join-Path $prefix 'data/chats/after.jsonl') "{`"mes`":`"new chat`"}`n"
    $preserve = @{}
    foreach ($file in @('config.yaml','data/settings.json','data/chats/after.jsonl','Start.cmd','Start-GoTavern.cmd')) {
        $preserve[$file] = (Get-FileHash -LiteralPath (Join-Path $prefix $file) -Algorithm SHA256).Hash
    }
    Assert-True ($requests.Count -eq 2 -and $requests[0] -ceq 'staging-rehearsal/checksums.txt' -and
        $requests[1] -cmatch '^staging-rehearsal/(gotavern-windows-(?:amd64|arm64)\.zip)$') 'Unexpected upgrade downloads'
    $archiveName = ($requests[1] -split '/')[-1]
    foreach ($pass in @('downgrade','repeat')) {
        $requests.Clear()
        & $installer -InstallDir $prefix -Version 'previous-rehearsal'
        Assert-True ($requests.Count -eq 2 -and $requests[0] -ceq 'previous-rehearsal/checksums.txt' -and
            $requests[1] -ceq "previous-rehearsal/$archiveName") "$pass fetched the wrong version"
        foreach ($file in @('gotavern.exe','src/tokenizers/old.model')) {
            $expected = (Get-FileHash -LiteralPath (Join-Path $oldFixture $file) -Algorithm SHA256).Hash
            Assert-True ((Get-FileHash -LiteralPath (Join-Path $prefix $file) -Algorithm SHA256).Hash -ceq $expected) "$pass did not restore $file"
        }
        $tokens = @(Get-ChildItem -LiteralPath (Join-Path $prefix 'src/tokenizers') -Recurse -Force)
        Assert-True ($tokens.Count -eq 1 -and $tokens[0].Name -ceq 'old.model') "$pass left stale tokenizers"
        foreach ($file in $preserve.Keys) {
            Assert-True ((Get-FileHash -LiteralPath (Join-Path $prefix $file) -Algorithm SHA256).Hash -ceq $preserve[$file]) "$pass changed $file"
        }
        Check-NoStaging
    }
    Write-Output 'PASS: explicit downgrade and retry install the prior payload and preserve edited state and both launchers'

    $prefix = Join-Path $work 'fresh'
    $failure = 'staging'
    $message = $null
    try { & $installer -InstallDir $prefix -Version 'staging-rehearsal' }
    catch { $message = $_.Exception.Message }
    Assert-True ($message -like '*simulated insufficient space*') 'Fresh install did not surface the copy failure'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $prefix 'gotavern.exe'))) 'Fresh install left a live partial executable'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $prefix 'src/tokenizers'))) 'Fresh install left a live partial tokenizer tree'
    Check-NoStaging
    Write-Output 'PASS: fresh install staging failure publishes neither executable nor tokenizers'

    # A path collision is not an old release. Refuse before moving either
    # occupant, not on cleanup after the new payload has already gone live.
    $failure = $null
    foreach ($case in @('binary-folder', 'tokenizer-file')) {
        $prefix = Join-Path $work ('conflict ' + $case)
        [IO.Directory]::CreateDirectory((Join-Path $prefix 'data')) | Out-Null
        [IO.Directory]::CreateDirectory((Join-Path $prefix 'src')) | Out-Null
        if ($case -eq 'binary-folder') {
            [IO.Directory]::CreateDirectory((Join-Path $prefix 'gotavern.exe')) | Out-Null
            [IO.Directory]::CreateDirectory((Join-Path $prefix 'src/tokenizers')) | Out-Null
            Put-Text (Join-Path $prefix 'gotavern.exe/user.txt') 'unrelated folder'
            Put-Text (Join-Path $prefix 'src/tokenizers/old.model') 'old tokens'
            $expectedError = 'Binary install target is not a file:*'
        } else {
            Put-Text (Join-Path $prefix 'gotavern.exe') 'old exe'
            Put-Text (Join-Path $prefix 'src/tokenizers') 'unrelated file'
            $expectedError = 'Tokenizer install target is not a directory:*'
        }
        Put-Text (Join-Path $prefix 'Start.cmd') 'original Node launcher'
        Put-Text (Join-Path $prefix 'config.yaml') 'original config'
        Put-Text (Join-Path $prefix 'data/settings.json') 'original data'
        $before = @{}
        foreach ($item in Get-ChildItem -LiteralPath $prefix -Force -Recurse) {
            $before[$item.FullName] = if ($item.PSIsContainer) { 'directory' } else {
                (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
            }
        }
        $message = $null
        try { & $installer -InstallDir $prefix -Version 'staging-rehearsal' }
        catch { $message = $_.Exception.Message }
        Assert-True ($message -like $expectedError) "Unexpected $case result: $message"
        $after = @(Get-ChildItem -LiteralPath $prefix -Force -Recurse)
        Assert-True ($after.Count -eq $before.Count) "$case changed the number of paths"
        foreach ($item in $after) {
            $stamp = if ($item.PSIsContainer) { 'directory' } else {
                (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
            }
            Assert-True ($stamp -ceq $before[$item.FullName]) "$case changed $($item.FullName)"
        }
        Check-NoStaging
        Write-Output "PASS: $case fails before activation and preserves the complete install tree"
    }

} finally {
    $env:GOTAVERN_RELEASES_BASE_URL = $oldMirror
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
