#Requires -Version 7.2
# Run only on a native Windows ARM64 host, against an archive built at ExpectedCommit.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$ExpectedCommit,
    [string]$Report,
    [string]$StockCheckout,
    [switch]$NodeHandback
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($NodeHandback -and -not $StockCheckout) { throw 'Node handback requires the original stock checkout' }

function Get-BytesSha256([byte[]]$Bytes) {
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant()
}
function Assert-Arm64Payload([string]$Exe, [string]$Sha) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Exe))
    try {
        if ($reader.ReadUInt16() -ne 0x5a4d) { throw 'Archive binary is not a PE file' }
        $reader.BaseStream.Position = 0x3c
        $reader.BaseStream.Position = $reader.ReadUInt32()
        if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0xaa64) { throw 'Expected native ARM64 PE machine 0xaa64' }
    } finally { $reader.Dispose() }
    $meta = @(& go version -m $Exe)
    if ($LASTEXITCODE -ne 0) { throw 'Failed to inspect binary Go build metadata' }
    $lines = @($meta | ForEach-Object { $_.Trim() })
    foreach ($key in @('GOOS=windows','GOARCH=arm64','CGO_ENABLED=0','vcs=git',"vcs.revision=$Sha",'vcs.modified=false')) {
        if ($lines -cnotcontains ("build`t" + $key)) { throw "Missing or wrong executable build setting: $key" }
    }
}

function Send-LocalRequest($Client, [string]$Method, [string]$Route, $Body = $null, [hashtable]$Headers = @{}) {
    $req = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method), $Route)
    try {
        if ($null -ne $Body) {
            $req.Content = [Net.Http.StringContent]::new(($Body | ConvertTo-Json -Compress -Depth 100), [Text.Encoding]::UTF8, 'application/json')
        }
        foreach ($key in $Headers.Keys) {
            if (-not $req.Headers.TryAddWithoutValidation([string]$key, [string]$Headers[$key])) { throw "Could not send local request header $key" }
        }
        $response = $Client.SendAsync($req).GetAwaiter().GetResult()
        try {
            $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            return [pscustomobject]@{Status=[int]$response.StatusCode; Bytes=$bytes; Length=$response.Content.Headers.ContentLength; ETag=[string]$response.Headers.ETag}
        } finally { $response.Dispose() }
    } finally { $req.Dispose() }
}
function Read-LocalJson($Client, [string]$Method, [string]$Route, $Body = $null) {
    $r = Send-LocalRequest $Client $Method $Route $Body
    if ($r.Status -ne 200) { throw "$Method $Route returned $($r.Status)" }
    return [Text.Encoding]::UTF8.GetString($r.Bytes) | ConvertFrom-Json -AsHashtable
}
function Invoke-LoopbackSmoke([string]$Exe, [string]$Prefix, [string]$TempRoot, $VersionOracle, $BundleOracle, [switch]$CopiedStock, [switch]$NodeMarkerReadback) {
    $config = Join-Path $TempRoot 'config.yaml'
    if ($CopiedStock) {
        $data = Join-Path $Prefix 'data'
        if (-not (Test-Path -LiteralPath $config -PathType Leaf)) { throw 'Prepared stock configuration is missing' }
    } else {
        $data = Join-Path $TempRoot 'user-data'
        [IO.File]::WriteAllText($config, "listen: false`nenableUserAccounts: false`nextensions:`n  enabled: false`n  autoUpdate: false`n")
    }
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); $port = $listener.LocalEndpoint.Port } finally { $listener.Stop() }
    $psi = [Diagnostics.ProcessStartInfo]::new($Exe)
    $psi.WorkingDirectory = $Prefix
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    foreach ($arg in @('start','--port',"$port",'--configPath',$config,'--dataRoot',$data,'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0')) {
        $psi.ArgumentList.Add($arg)
    }
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.BaseAddress = [Uri]"http://127.0.0.1:$port/"
    $client.Timeout = [TimeSpan]::FromSeconds(5)
    $client.DefaultRequestHeaders.AcceptEncoding.ParseAdd('identity')
    $proc = $null
    $stdout = $null
    $stderr = $null
    try {
        $proc = [Diagnostics.Process]::Start($psi)
        $stdout = $proc.StandardOutput.ReadToEndAsync()
        $stderr = $proc.StandardError.ReadToEndAsync()
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        $version = $null
        while ($deadline.Elapsed.TotalSeconds -lt 60) {
            if ($proc.HasExited) { throw "GoTavern exited before serving /version (code $($proc.ExitCode))" }
            try { $version = Send-LocalRequest $client GET '/version'; break }
            catch { Start-Sleep -Milliseconds 150 }
        }
        if ($null -eq $version -or $version.Status -ne 200 -or (Get-BytesSha256 $version.Bytes) -cne $VersionOracle.get.sha256 -or
            [Text.Encoding]::UTF8.GetString($version.Bytes) -cne $VersionOracle.get.body) { throw 'Served /version does not match the exact stock Node capture' }

        foreach ($method in @('GET','HEAD')) {
            $case = @($BundleOracle.cases | Where-Object { $_.method -ceq $method -and $_.validator -ceq 'none' })
            if ($case.Count -ne 1) { throw "Expected one unconditional $method /lib.js capture" }
            $r = Send-LocalRequest $client $method '/lib.js'
            if ($r.Status -ne $case[0].status -or $r.Length -ne [long]$case[0].length -or $r.Bytes.Length -ne $case[0].bodyBytes -or
                (Get-BytesSha256 $r.Bytes) -cne $case[0].bodySha256) { throw "$method /lib.js does not match pinned bytes and length" }
        }
        if ($CopiedStock) {
            $static = [IO.File]::ReadAllBytes((Join-Path $Prefix 'public/scripts/chats.js'))
            $staticHash = Get-BytesSha256 $static
            $plain = Send-LocalRequest $client GET '/scripts/chats.js'
            if ($plain.Status -ne 200 -or (Get-BytesSha256 $plain.Bytes) -cne $staticHash -or
                $plain.ETag -cnotmatch '^W/"[a-f0-9]+-[a-f0-9]+"$') { throw 'Copied stock script or its disk validator did not match' }
            $probeHeaders = @{'If-None-Match'=$plain.ETag}
            $conditional = Send-LocalRequest $client GET '/scripts/chats.js' $null $probeHeaders
            if ($conditional.Status -ne 304 -or $conditional.Bytes.Length -ne 0) { throw 'Copied stock script did not return its empty 304' }
            $probeHeaders['Cache-Control'] = 'no-cache'
            $forced = Send-LocalRequest $client GET '/scripts/chats.js' $null $probeHeaders
            if ($forced.Status -ne 200 -or (Get-BytesSha256 $forced.Bytes) -cne $staticHash) { throw 'Forced refresh did not return exact copied stock script' }
        }
        $csrf = Read-LocalJson $client GET '/csrf-token'
        if (-not $csrf.token) { throw 'Missing session CSRF token' }
        $client.DefaultRequestHeaders.Add('X-CSRF-Token', [string]$csrf.token)
        $current = Read-LocalJson $client POST '/api/settings/get' @{}
        $settings = $current.settings | ConvertFrom-Json -AsHashtable
        if ($NodeMarkerReadback -and ($settings.goTavernArmSmokeMarker -cne 'ARM64 原版设置 ✓' -or
            $settings.goTavernNodeHandbackMarker -cne 'Node 回接 ✓')) { throw 'Go did not reopen both settings after Node handback' }
        $marker = 'ARM64 原版设置 ✓'
        $settings['goTavernArmSmokeMarker'] = $marker
        $save = Read-LocalJson $client POST '/api/settings/save' $settings
        $reopened = Read-LocalJson $client POST '/api/settings/get' @{}
        $onDisk = [IO.File]::ReadAllText((Join-Path $data 'default-user/settings.json')) | ConvertFrom-Json -AsHashtable
        if ($save.result -cne 'ok' -or ($reopened.settings | ConvertFrom-Json -AsHashtable).goTavernArmSmokeMarker -cne $marker -or
            $onDisk.goTavernArmSmokeMarker -cne $marker) { throw 'Unicode settings did not survive real HTTP save and disk readback' }
        $result = [ordered]@{versionSha256=(Get-BytesSha256 $version.Bytes); libGetAndHeadMatchStock=$true; unicodeSettingsServedAndOnDisk=$true}
        if ($CopiedStock) {
            $result['installedScriptSha256'] = $staticHash
            $result['installedScriptConditional'] = $true
            $result['installedScriptForcedReload'] = $true
        }
        return $result
    } finally {
        $client.Dispose()
        if ($null -ne $proc) {
            try {
                if (-not $proc.HasExited) { $proc.Kill($true) }
                if (-not $proc.WaitForExit(10000)) { throw 'Could not stop disposable GoTavern server' }
                # Drain both redirected pipes; cleanup is not evidence of graceful shutdown.
                if ($null -ne $stdout) { $null = $stdout.GetAwaiter().GetResult() }
                if ($null -ne $stderr) { $null = $stderr.GetAwaiter().GetResult() }
            } finally { $proc.Dispose() }
        }
    }
}

$osArch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
$processArch = [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture.ToString()
if (-not $IsWindows -or $osArch -ne 'Arm64' -or $processArch -ne 'Arm64') {
    throw "This gate requires native Windows ARM64 and ARM64 PowerShell; OS=$osArch, process=$processArch, Windows=$IsWindows"
}
$root = Split-Path $PSScriptRoot -Parent
$revision = & git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision -cne $ExpectedCommit) { throw 'Checkout must match the exact expected build commit' }
& git -C $root diff --quiet HEAD --
if ($LASTEXITCODE -ne 0) { throw 'Native smoke requires an unchanged tracked source tree' }
$pin = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17'
if ([IO.File]::ReadAllText((Join-Path $root 'upstream/SILLYTAVERN_VERSION')).Trim() -cne '1.19.1' -or
    [IO.File]::ReadAllText((Join-Path $root 'upstream/SILLYTAVERN_COMMIT')).Trim() -cne $pin) { throw 'Checkout is not the active 1.19.1 pin' }
$oracleDir = Join-Path $root 'tests/oracle/1.19.1'
$vo = Get-Content -Raw -LiteralPath (Join-Path $oracleDir 'version-wire.json') | ConvertFrom-Json -AsHashtable
$bo = Get-Content -Raw -LiteralPath (Join-Path $oracleDir 'lib-method-validators.json') | ConvertFrom-Json -AsHashtable
foreach ($o in @($vo,$bo)) { if ($o.baseline.version -cne '1.19.1' -or $o.baseline.commit -cne $pin) { throw 'Wrong stock evidence identity' } }
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ('GoTavern 茶室 ARM64 ' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
try {
    $prefix = Join-Path $work 'release'
    Expand-Archive -LiteralPath $archivePath -DestinationPath $prefix
    $exe = Join-Path $prefix 'gotavern.exe'
    Assert-Arm64Payload $exe $ExpectedCommit
    $meta = (& $exe version --json) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'Archive executable could not run on native ARM64' }
    $ident = $meta | ConvertFrom-Json -AsHashtable
    if ($ident.gotavern_version -cne 'v0.1.0-beta.2' -or $ident.sillytavern_version -cne '1.19.1' -or $ident.sillytavern_commit -cne $pin) { throw 'Wrong binary release or upstream identity' }
    $assets = @(& $exe assets verify)
    $tokenDir = [IO.Path]::GetFullPath((Join-Path $prefix 'src/tokenizers'))
    if ($LASTEXITCODE -ne 0 -or $assets -inotcontains "verified installed tokenizers ($tokenDir)") { throw 'Release-layout tokenizer tree did not verify beside the executable' }
    $checks = Invoke-LoopbackSmoke $exe $prefix $work $vo $bo
    $evidence = [ordered]@{platform='native Windows ARM64'; hostArchitecture=$osArch; processArchitecture=$processArch; commit=$revision; upstreamCommit=$pin; archiveSha256=(Get-FileHash -LiteralPath $archivePath).Hash.ToLowerInvariant(); binarySha256=(Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant(); checks=$checks}
    if ($StockCheckout) {
        $copiedRoot = Join-Path $work 'SillyTavern 原版'
        $prep = (& node (Join-Path $root 'tools/scoped/prepare-windows-stock-copy.mjs') $StockCheckout $prefix $copiedRoot) -join "`n"
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the exact copied stock install' }
        $copy = $prep | ConvertFrom-Json -AsHashtable
        if ($copy.stock.commit -cne $pin -or $copy.stock.version -cne '1.19.1' -or $copy.binarySHA256 -cne $evidence.binarySha256) {
            throw 'Copied install has a wrong stock or executable identity'
        }
        $copiedExe = Join-Path $copiedRoot 'gotavern.exe'
        Assert-Arm64Payload $copiedExe $ExpectedCommit
        $copyAssets = @(& $copiedExe assets verify)
        $copyTokenDir = [IO.Path]::GetFullPath((Join-Path $copiedRoot 'src/tokenizers'))
        if ($LASTEXITCODE -ne 0 -or $copyAssets -inotcontains "verified installed tokenizers ($copyTokenDir)") {
            throw 'Copied install tokenizer tree did not verify'
        }
        $copyChecks = Invoke-LoopbackSmoke $copiedExe $copiedRoot $copiedRoot $vo $bo -CopiedStock
        & git -C $copiedRoot diff --quiet HEAD --
        if ($LASTEXITCODE -ne 0) { throw 'Running the packaged binary changed a tracked stock file' }
        if ((Get-FileHash -LiteralPath (Join-Path $copiedRoot 'config.yaml')).Hash.ToLowerInvariant() -cne $copy.configSHA256 -or
            (Get-FileHash -LiteralPath (Join-Path $copiedRoot 'Start.bat')).Hash.ToLowerInvariant() -cne $copy.stockLauncherSHA256 -or
            (Get-FileHash -LiteralPath (Join-Path $copiedRoot 'LICENSE')).Hash.ToLowerInvariant() -cne $copy.stockLicenseSHA256 -or
            (Test-Path -LiteralPath (Join-Path $copiedRoot 'node_modules'))) {
            throw 'Copied config or launch assets changed, or unexpected npm dependencies appeared'
        }
        $evidence['copiedStock'] = [ordered]@{
            upstream=$copy.stock; stockTree=$copy.tree; stockTokenizersPreserved=$copy.stockTokenizersPreserved;
            tokenizersAdded=$copy.tokenizersAdded; configSHA256=$copy.configSHA256; stockLauncherUntouched=$true;
            allTrackedFilesUntouched=$true; noNpmDependencies=$true; checks=$copyChecks;
            processStopMode='Windows process cleanup, not a graceful-stop claim'
        }
        if ($NodeHandback) {
            # The no-dependencies proof must finish before this separate Node leg.
            $handoffPath = Join-Path $work 'go-before-node.json'
            [IO.File]::WriteAllText($handoffPath, ($evidence | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
            $nodeRuntime = (& node -p "process.platform + ':' + process.arch + ':' + process.versions.node")
            if ($LASTEXITCODE -ne 0 -or $nodeRuntime -cne 'win32:arm64:24.19.0') { throw 'Expected native pinned Node' }
            Push-Location -LiteralPath $copiedRoot
            try {
                # Package trees are installed only in the disposable fixture, not the source checkout.
                & npm.cmd ci --ignore-scripts --no-audit --no-fund
                if ($LASTEXITCODE -ne 0) { throw 'Could not stage the locked stock Node dependencies' }
            } finally { Pop-Location }
            $handoff = (& node (Join-Path $root 'tools/scoped/check-windows-node-handback.mjs') $copiedRoot $handoffPath $ExpectedCommit) -join "`n"
            if ($LASTEXITCODE -ne 0) { throw 'Stock Node did not reopen and persist the Go settings' }
            $nodeReceipt = $handoff | ConvertFrom-Json -AsHashtable
            if ($nodeReceipt.candidate -cne $ExpectedCommit -or $nodeReceipt.upstream -cne $pin -or
                -not $nodeReceipt.goMarkerReadByNode -or -not $nodeReceipt.nodeMarkerReopened) { throw 'Invalid Node handback receipt' }
            $null = Invoke-LoopbackSmoke $copiedExe $copiedRoot $copiedRoot $vo $bo -CopiedStock -NodeMarkerReadback
            $roundtripSettings = [IO.File]::ReadAllText((Join-Path $copiedRoot 'data/default-user/settings.json')) | ConvertFrom-Json -AsHashtable
            if ($roundtripSettings.goTavernNodeHandbackMarker -cne 'Node 回接 ✓') { throw 'Go rewrote or lost the Node settings marker' }
            & git -C $copiedRoot diff --quiet HEAD --
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath (Join-Path $copiedRoot 'config.yaml')).Hash.ToLowerInvariant() -cne $copy.configSHA256) {
                throw 'Native handback changed the stock launcher, a tracked file, or the complete config'
            }
            $nodeReceipt['goReopenedNodeMarker'] = $true
            $evidence['nodeSettingsHandback'] = $nodeReceipt
        }
    }
    $json = $evidence | ConvertTo-Json -Depth 8
    if ($Report) {
        $stream = [IO.File]::Open([IO.Path]::GetFullPath($Report), 'CreateNew', 'Write', 'None')
        try { $out = [Text.Encoding]::UTF8.GetBytes($json + "`n"); $stream.Write($out,0,$out.Length) } finally { $stream.Dispose() }
    }
    Write-Output $json
} finally { Remove-Item -LiteralPath $work -Recurse -Force }
