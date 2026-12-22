#!/usr/bin/env bash
# Apply these restrictions only on disposable hosted runners. The setup step
# has already populated the pinned extension cache and the Go build directory.
set -euo pipefail
[[ $GITHUB_ACTIONS == true && $RUNNER_ENVIRONMENT == github-hosted ]]
[[ -n $GOTAVERN_EXTENSION_SEED_ROOT ]]
export GIT_ALLOW_PROTOCOL=file
case "$RUNNER_OS" in
    Windows)
        exec pwsh -NoLogo -NoProfile -NonInteractive -File scripts/run-desktop-extensions.ps1 "$@"
        ;;
    macOS)
        # The policy follows the harness, browser and both servers. Leave
        # local Unix socket IPC available to Chromium and the runner.
        policy='(version 1)
            (allow default)
            (deny network-outbound (remote ip "*:*") (with no-report))
            (allow network-outbound (remote ip "localhost:*"))'
        sandbox=(/usr/bin/sandbox-exec -p "$policy")
        # Use an address assigned to this runner itself. A TCP refusal
        # would indicate that the network stack was reachable.
        "${sandbox[@]}" node --input-type=module <<'JS'
import { networkInterfaces } from 'node:os';
import { createConnection } from 'node:net';
import { once } from 'node:events';
const local = Object.values(networkInterfaces()).flat().find(n => n.family === 'IPv4' && !n.internal);
if (!local) throw Error('Missing native address for the sandbox check');
const client = createConnection({ host: local.address, port: 9 });
try {
    await once(client, 'connect', { signal: AbortSignal.timeout(3000) });
    throw Error('Unrestricted native connection');
} catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    console.log('Native sandbox denied non-loopback TCP', error.code);
} finally {
    client.destroy();
}
JS
        exec "${sandbox[@]}" node tests/browser/third-party-extensions-run.mjs "$@"
        ;;
    *) echo "Use the Linux loopback namespace on Linux" >&2; exit 2 ;;
esac
