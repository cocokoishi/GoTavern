# Scope the rules to this job's executable paths. Leave the runner, Actions
# services, firewall profiles and every pre-existing rule untouched.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Only hosted Windows runners may run this lifecycle check'
}
if (-not $env:GOTAVERN_EXTENSION_SEED_ROOT -or $env:GIT_ALLOW_PROTOCOL -ne 'file') {
    throw 'Missing pinned, local-only extension inputs'
}
$node = (Get-Command 'node.exe' -CommandType Application).Source
$server = (Resolve-Path -LiteralPath '.browser-bin/gotavern.exe').Path
$cache = Join-Path $env:LOCALAPPDATA 'ms-playwright'
$browsers = @(Get-ChildItem -LiteralPath $cache -File -Recurse |
    Where-Object { $_.Name -in @('chrome.exe', 'headless_shell.exe', 'chrome-headless-shell.exe') })
if ($browsers.Count -eq 0) { throw 'Missing Chromium binaries' }
$programs = @($node, $server) + $browsers.FullName
$profiles = Get-NetFirewallProfile -PolicyStore ActiveStore
if (-not $profiles -or ($profiles | Where-Object { $_.Enabled -ne 'True' })) {
    throw 'The hosted firewall must be active before the browser starts'
}
$remote = @('0.0.0.0-126.255.255.255', '128.0.0.0-255.255.255.255', '::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
$created = @()
try {
    foreach ($program in $programs) {
        $name = 'GoTavern-' + [guid]::NewGuid().ToString()
        New-NetFirewallRule -Name $name -DisplayName $name -Program $program -Profile Any `
            -Direction Outbound -RemoteAddress $remote -Action Block -Enabled True | Out-Null
        $created += $name
        $rule = Get-NetFirewallRule -Name $name -PolicyStore ActiveStore
        if ($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block' -or $rule.Direction -ne 'Outbound') {
            throw 'The lifecycle rule did not enter the active policy'
        }
    }
    Write-Host "Activated $($created.Count) program-specific outbound rules"
    & $node tests/browser/third-party-extensions-run.mjs @args
    $result = $LASTEXITCODE
} finally {
    foreach ($name in $created) { Remove-NetFirewallRule -Name $name }
}
exit $result
