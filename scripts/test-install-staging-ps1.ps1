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
function Assert-True($actual, [string]$message) { if (-not $actual) { throw $message } }
function Put-Text([string]$file, [string]$text) { [IO.File]::WriteAllText($file, $text) }

# Exercise the real extraction, checksum and activation logic on a valid small archive.
# Only the download transport and one selected I/O failure are test doubles.
function Invoke-WebRequest([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile) {
    $base = ([Uri]$Uri).Segments[-1]
    if ($base -eq 'checksums.txt') {
        Put-Text $OutFile ("$archiveHash  gotavern-windows-amd64.zip" + [Environment]::NewLine +
                           "$archiveHash  gotavern-windows-arm64.zip" + [Environment]::NewLine)
    } elseif ($base -in @('gotavern-windows-amd64.zip','gotavern-windows-arm64.zip')) {
        [IO.File]::Copy($zip, $OutFile)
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
    $archiveHash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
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

} finally {
    $env:GOTAVERN_RELEASES_BASE_URL = $oldMirror
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
