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
            (deny network-outbound (with no-report))
            (allow network-outbound (remote unix-socket))
            (allow network-outbound (remote ip "localhost:*"))'
        sandbox=(/usr/bin/sandbox-exec -p "$policy")
        # An IP assigned to the runner can still be a local destination.
        # Use a TEST-NET-1 address that is not assigned here. A temporary
        # blackhole host route on lo0 makes even a broken policy safe to
        # test. Never replace a route or continue without checking it.
        address=192.0.2.173
        sudo -n /sbin/route -n add -host "$address" 127.0.0.1 -blackhole
        remove_check_route() {
            sudo -n /sbin/route -n delete -host "$address" 127.0.0.1
        }
        trap remove_check_route EXIT
        "${sandbox[@]}" node scripts/check-desktop-loopback.mjs "$address"
        remove_check_route
        trap - EXIT
        exec "${sandbox[@]}" node tests/browser/third-party-extensions-run.mjs "$@"
        ;;
    *) echo "Use the Linux loopback namespace on Linux" >&2; exit 2 ;;
esac
