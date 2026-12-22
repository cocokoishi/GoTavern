#!/usr/bin/env bash
# Keep the deployed browser, reference server, candidate and recording peer
# inside the same transient Linux network namespace. Fetch source and install
# dependencies first. Do not copy the runner's token or proxy configuration.
set -euo pipefail
[[ $GITHUB_ACTIONS == true && $RUNNER_OS == Linux && $# -gt 0 ]]
uid=$(id -u)
gid=$(id -g)
[[ $uid != 0 ]]
vars=()
for name in HOME USER LOGNAME PATH LANG LC_ALL TZ TMPDIR CI GITHUB_ACTIONS GITHUB_WORKSPACE \
            GITHUB_EVENT_NAME GITHUB_REPOSITORY GITHUB_WORKFLOW GITHUB_REF GITHUB_SHA GITHUB_RUN_ID GITHUB_RUN_ATTEMPT RUNNER_TEMP RUNNER_OS \
            PINNED_BASELINE_COMMIT PINNED_READY_MS GOTAVERN_BINARY GOTAVERN_REFERENCE PLAYWRIGHT_BROWSERS_PATH \
            GOTAVERN_RECORDING_VERSION GOTAVERN_RECORDING_SOURCE GOTAVERN_PROVIDER_WIRE_GO_CAPTURES \
            GOTAVERN_MOCK_PROVIDER_BINARY GOTAVERN_ORACLE_BUILD_ROOT GOCACHE GOPATH GOMODCACHE \
            GOTAVERN_EXTENSION_SEED_ROOT \
            PROBE_NETWORK_HOP PROBE_CUT_AFTER_FRAMES PROBE_PRESET_VARIANT PROBE_PRESET_CONTEXT \
            Q20_REPLY_PREFIX Q20_REGEN_SECOND_MARKER Q21_CHARACTER_NAME Q21_EXPECTED_TREE \
            PROBE_MODE PROBE_SOURCE PROBE_FRAME_MS PROBE_FRAME_COUNT PROBE_PINNED_REDIRECT_FILE \
            A19_SCRATCH A19_PROVIDER_BINARY A19_DATA_ROOT A19_TURN_TIMEOUT_MS A19_GROUP_TURN_TIMEOUT_MS \
            A19_REPLY_TIMEOUT_MS A19_NEWCHAT_TIMEOUT_MS A19_IMPORT_TIMEOUT_MS; do
    if [[ -v $name ]]; then vars+=("$name=${!name}"); fi
done
# The privileged part only brings up the new loopback interface. Run
# repository and dependency code as the caller with no new privileges.
exec sudo -n /usr/bin/unshare --net -- /bin/bash -euc '
    /usr/sbin/ip link set dev lo up
    test "$(/usr/sbin/ip -o link show | wc -l)" -eq 1
    test -z "$(/usr/sbin/ip -4 route show default)"
    test -z "$(/usr/sbin/ip -6 route show default)"
    /usr/sbin/ip -brief address show dev lo
    user=$1 group=$2
    shift 2
    exec /usr/bin/setpriv --reuid="$user" --regid="$group" --init-groups --no-new-privs /usr/bin/env -i "$@"
' loopback "$uid" "$gid" "${vars[@]}" "$@"
