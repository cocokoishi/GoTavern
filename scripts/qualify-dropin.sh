#!/bin/sh
# Drop a PACKAGED release archive into a stock SillyTavern tree and prove it works there.
#
# THE REPORT THIS REPRODUCES. A user took a published release, put the binary into a working SillyTavern
# directory and it hung. No gate in this repository could have seen it: `release-qualification.yml`
# unpacks archives into a directory IT created (no config.yaml, no data/, no extensions, no public/) and
# `release-install-smoke.yml` installs into an EMPTY prefix. `AGENTS.md` rules 23, 34 and 38 require the
# shipped artifact, unpacked, starting against a stock tree with existing config and existing data.
# `docs/startup-state-machine.md` section 1 records why such a hang is hard to read: `cmd/gotavern/main.go`
# prints NOTHING between `main()` and "listener ready", so a hang anywhere in a 17-step startup chain is
# indistinguishable from a hang anywhere else.
#
# WHAT THIS RUNS, per layout (see LAYOUTS below):
#   1. build a stock tree from this repository's vendored pinned baseline (`scripts/build-stock-tree.sh`)
#   2. hash `extensions/**` and every extension's `git status`, and hash `data/**` -- BEFORE anything runs
#   3. unpack the PACKAGED archive and lay it over the tree exactly as a user does: the archive's own
#      files, in the archive's own layout, into the tree root. No `go build`, no source tree
#   4. boot it with a HARD 30 s readiness bound that POLLS a readiness signal -- never a fixed sleep
#      (AGENTS.md rule 33)
#   5. on timeout: SIGQUIT the process for a goroutine dump, print the whole log, and state whether a
#      stage trace exists at all -- a hang must name itself, and if it cannot, that absence is reported
#      as the finding rather than papered over with a longer bound
#   6. API smoke: settings, character list, chat read -- through the browser's real CSRF handshake
#   7. assert boot mutated nothing: the extension hashes and `git status` are identical, and the seeded
#      data is byte-identical
#   8. graceful shutdown (SIGTERM, bounded), then RESTART and re-read the chat: persistence survives
#
# LAYOUTS. The two the Linux archive can be tested in, and what each one MEANS (they are not variations
# of the same claim):
#   cwd-root      CWD = the tree. config.yaml and data/ resolve inside the tree. This is the documented
#                 "put the binary in your SillyTavern directory" path, and it is the one that must see
#                 the user's existing characters, chats and settings.
#   foreign-cwd   binary in the tree, CWD empty and elsewhere. GoTavern must use the installation
#                 tree (not start a fresh server in the working directory). This is not a claim
#                 about how pinned Node resolves its config from a foreign directory.
#
# WHAT THIS DOES NOT COVER, stated here so a green is not read as more:
#   - the Windows archive and `Start.cmd`: THIS script and its step stay Linux-only, and the Windows half
#     lives in `scripts/qualify-dropin.ps1` with its own runner (jobs `windows-inputs` and `dropin-windows`
#     in `.github/workflows/dropin-qualification.yml`). The twin deliberately does NOT build its own stock
#     tree: it consumes the tree `scripts/build-stock-tree.sh` produced for the same commit and asserts, by
#     file count, per-file digest and manifest digest, that the tree that arrived on Windows IS that tree --
#     a PowerShell port of the builder would be a second source of truth and could drift into a false gate.
#   - updater EGRESS is observed, not proven absent: two socket samples are taken (at ready and 2 s
#     later) and any non-loopback socket owned by the process fails the run, but a request that
#     completed between samples cannot be seen. The MUTATION half of the same requirement is proven
#     exactly (hashes + git status). A network-namespace boot is the follow-up that would close it.
#   - `assets verify` is not run here: the archive in a drop-in tree sits beside the user's own
#     `src/tokenizers`, and whether that is the archive's tree or the stock tree is a packaging question
#     this script REPORTS (see the layout report) rather than asserts.
#
# Usage: scripts/qualify-dropin.sh --archive <path> --layout cwd-root|foreign-cwd [--port N] [--tree DIR] [--node-stock-report FILE | --skip-api-smoke] [--keep]
# Requirements: sh, python3 (index parse), curl, jq, git, find, sha256sum, ss (optional).

set -eu

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
REPO_ROOT=$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd -P)

ARCHIVE=""
LAYOUT=""
TREE_INPUT=""
PORT="${PORT:-8797}"
KEEP=0
READINESS_BOUND=30
SHUTDOWN_BOUND=20
CONFIG_MODE="full"
SKIP_API_SMOKE=0
NODE_STOCK_REPORT=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --archive) [ "$#" -ge 2 ] || { echo "error: --archive needs a path" >&2; exit 2; }; ARCHIVE=$2; shift 2 ;;
        --layout)  [ "$#" -ge 2 ] || { echo "error: --layout needs a value" >&2; exit 2; }; LAYOUT=$2; shift 2 ;;
        --port)    [ "$#" -ge 2 ] || { echo "error: --port needs a value" >&2; exit 2; }; PORT=$2; shift 2 ;;
        --config)  [ "$#" -ge 2 ] || { echo "error: --config needs full or minimal" >&2; exit 2; }; CONFIG_MODE=$2; shift 2 ;;
        --tree)    [ "$#" -ge 2 ] || { echo "error: --tree needs a path" >&2; exit 2; }; TREE_INPUT=$2; shift 2 ;;
        --node-stock-report) [ "$#" -ge 2 ] || { echo "error: --node-stock-report needs a path" >&2; exit 2; }; NODE_STOCK_REPORT=$2; shift 2 ;;
        --skip-api-smoke) SKIP_API_SMOKE=1; shift ;;
        --keep)    KEEP=1; shift ;;
        *) echo "error: unknown argument: $1" >&2; exit 2 ;;
    esac
done

if [ -z "$ARCHIVE" ] || [ -z "$LAYOUT" ]; then
    echo "usage: $0 --archive <path> --layout cwd-root|foreign-cwd [--config full|minimal] [--port N] [--tree DIR] [--keep]" >&2
    exit 2
fi
case "$CONFIG_MODE" in
    full|minimal) ;;
    *) echo "error: --config must be 'full' or 'minimal'" >&2; exit 2 ;;
esac
case "$LAYOUT" in
    cwd-root|foreign-cwd) ;;
    *) echo "error: unsupported layout '$LAYOUT' (this script runs cwd-root and foreign-cwd)" >&2; exit 2 ;;
esac
[ -s "$ARCHIVE" ] || { echo "FAIL: archive not found or empty: $ARCHIVE" >&2; exit 1; }
if [ -n "$NODE_STOCK_REPORT" ]; then
    [ -n "$TREE_INPUT" ] && [ -s "$NODE_STOCK_REPORT" ] && [ "$CONFIG_MODE" = full ] && [ "$SKIP_API_SMOKE" = 0 ] ||
        { echo "error: --node-stock-report requires --tree, its report, full config, and active API smoke" >&2; exit 2; }
fi

WORK="$REPO_ROOT/.dropin-work/$LAYOUT"
LOG="$WORK/server.log"
BASE="http://127.0.0.1:$PORT"
PASSES=0

ok()   { PASSES=$((PASSES + 1)); echo "ok: $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

# A failed run must leave the operator with the log, not with a bare exit code.
dump_context() {
    echo "::group::server log ($LOG)"
    if [ -f "$LOG" ]; then tail -120 "$LOG"; else echo "(no log was produced)"; fi
    echo "::endgroup::"
}

# --- 1. the stock tree ---------------------------------------------------------------------
echo "=== layout: $LAYOUT ==="
rm -rf "$WORK"
mkdir -p "$WORK"
TREE="$WORK/tree"
if [ -n "$TREE_INPUT" ]; then
    # A TREE THE CALLER BUILT. The default scenarios use the DERIVED tree from scripts/build-stock-tree.sh,
    # a useful approximation but not the shape a real pinned server writes. A caller that can produce a
    # Node-originated tree (tools/build-node-stock-tree.mjs boots the pinned server and drives its own
    # endpoints) passes it here and gets the SAME packaged-archive qualification over that tree.
    [ -d "$TREE_INPUT" ] || fail "--tree is not a directory: $TREE_INPUT"
    cp -a "$TREE_INPUT/." "$TREE/"
    echo "tree: copied from $TREE_INPUT ($(find "$TREE" -type f | wc -l) files)"
else
    sh "$SCRIPT_DIR/build-stock-tree.sh" "$TREE" | sed 's/^/  /'
fi

# --- 1b. the config VARIANT ----------------------------------------------------------------
# `full` (default) is the pristine pinned default: every key present, which is what SillyTavern's
# postinstall leaves and what a tree that has never been trimmed holds.
#
# `minimal` is the config a DIFFERENT and very common tree holds: one that has been run, so SillyTavern
# rewrote it and kept only the keys a user cares about. The pinned source then merges its defaults back in
# at startup (`configinit` mergeDefaults), which per docs/startup-state-machine.md section 3 triggers an
# ATOMIC REWRITE of config.yaml -- and the defaults it merges carry `extensions.autoUpdate: true`. That
# rewrite is the mechanism behind the third user report (P0-C), so this variant exists to MEASURE it in
# the drop-in layout rather than to assume it from the source reading. The keys below are a labelled
# DERIVATION of a used config, not a recording of one.
if [ "$CONFIG_MODE" = "minimal" ]; then
    cat > "$TREE/config.yaml" <<'MINIMAL_CONFIG'
dataRoot: ./data
port: 8000
listen: false
whitelistMode: true
basicAuthMode: false
enableUserAccounts: false
securityOverride: false
extensions:
  enabled: true
  autoUpdate: false
enableServerPlugins: false
MINIMAL_CONFIG
    echo "config variant: minimal ($(wc -l < "$TREE/config.yaml") lines, extensions.autoUpdate: false)"
else
    echo "config variant: full (the pristine pinned default, $(wc -l < "$TREE/config.yaml") lines)"
fi

# --- 2. baseline, before anything executes -------------------------------------------------
hash_tree() {
    # Path + content digest of every file, sorted: one line per file, so a diff names the file.
    #
    # FIND AND HASH ARE NOT ATOMIC, and the tree being hashed contains a LIVE GIT REPOSITORY, so git can
    # create and delete a transient file between the two: `.git/index.lock` (a status refresh) and
    # `.git/objects/maintenance.lock` (a background `git maintenance run --auto`). Run 40181821141 died on
    # exactly that, with `sha256sum: .../.git/objects/maintenance.lock: No such file or directory` and
    # `xargs` exit 123 -- a red run that said nothing about GoTavern. The fixture no longer schedules
    # background maintenance (`scripts/build-stock-tree.sh`), and this function re-takes the WHOLE listing
    # if a file vanished under it, up to three times. Nothing is excluded and no file is skipped: a retry
    # re-measures everything, and a file that keeps vanishing still fails the run.
    attempt=0
    while [ "$attempt" -lt 3 ]; do
        if ( cd "$1" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum ) > "$WORK/hash.tmp" 2> "$WORK/hash.err"; then
            cat "$WORK/hash.tmp"
            return 0
        fi
        attempt=$((attempt + 1))
        # THE ERROR TEXT IS KEPT. It is what identified the maintenance lock as git's rather than
        # GoTavern's, so swallowing it would trade this flake for an unreadable red.
        echo "hash_tree($1): attempt ${attempt} of 3 failed:" >&2
        sed 's/^/  /' "$WORK/hash.err" >&2 || true
        sleep 1
    done
    echo "FAIL: could not hash '$1' after 3 attempts: a file kept vanishing or could not be read under the listing" >&2
    return 1
}
ext_git_status() {
    find "$TREE" -name .git -maxdepth 6 -type d 2>/dev/null | LC_ALL=C sort | while read -r gitdir; do
        repo=$(dirname "$gitdir")
        printf '%s: %s\n' "${repo#$TREE/}" "$(git -C "$repo" status --porcelain | tr '\n' '|')"
    done
}
hash_tree "$TREE/public/scripts/extensions" > "$WORK/extensions.before"
ext_git_status > "$WORK/extstatus.before"
hash_tree "$TREE/data" > "$WORK/data.before"
hash_tree "$TREE/src/tokenizers" > "$WORK/tokenizers.before"
cp "$TREE/config.yaml" "$WORK/config.before"
echo "baseline: $(wc -l < "$WORK/extensions.before") extension files, $(wc -l < "$WORK/data.before") data files, $(wc -l < "$WORK/tokenizers.before") tokenizer files"

# --- 3. lay the PACKAGED archive over the tree ---------------------------------------------
# EXACTLY what a user does: the archive is unpacked and its contents land in the tree root. Nothing is
# reorganised, renamed or moved, because "does the archive's layout work here" is the question.
RELEASE="$WORK/release"
mkdir -p "$RELEASE"
tar -xzf "$ARCHIVE" -C "$RELEASE"
[ -f "$RELEASE/gotavern" ] || fail "the archive does not contain gotavern at its root"
# The archive must NOT carry runtime state (release.yml asserts this too; repeated because a drop-in is
# precisely where such a file would do damage).
for forbidden in config.yaml data extensions; do
    [ ! -e "$RELEASE/$forbidden" ] || fail "the archive carries $forbidden, which must never ship"
done
echo "archive payload: $(find "$RELEASE" -maxdepth 1 -mindepth 1 -printf '%f ' | sed 's/ $//')"

# The packaging difference this job exists to measure: what the RELEASE carries that a stock tree also
# has, and what it does not carry at all.
echo "--- packaging difference, measured on this tree ---"
for item in src/tokenizers public default config.yaml; do
    if [ -e "$RELEASE/$item" ]; then
        echo "  archive carries $item: YES"
    else
        echo "  archive carries $item: no (the tree's own copy is what the runtime will see: $( [ -e "$TREE/$item" ] && echo present || echo absent ))"
    fi
done

cp -R "$RELEASE/." "$TREE/"
chmod 0755 "$TREE/gotavern"
[ -x "$TREE/gotavern" ] || fail "the unpacked binary is not executable"

if [ "$LAYOUT" = "cwd-root" ]; then
    RUN_DIR="$TREE"
else
    # Foreign CWD: a directory that knows nothing about the tree.
    RUN_DIR="$WORK/foreign-cwd"
    mkdir -p "$RUN_DIR"
fi
echo "run directory (CWD): $RUN_DIR"

# --- 4/5. boot, with a bounded readiness POLL and a diagnosis on timeout ---------------------
BIN="$TREE/gotavern"
server_pid=""
# A failed assertion after readiness (including a bad oracle fixture) must not leave
# a packaged server running. Clear the PID when we have reaped it.
trap 'if [ -n "$server_pid" ]; then kill -TERM "$server_pid" 2>/dev/null || true; fi' EXIT

start_server() {
    : > "$LOG"
    # THE STAGE TRACE IS ASKED FOR EXPLICITLY. The tracer that landed on `main` while this lane ran
    # (`internal/app/startup_trace.go`) is QUIET BY DEFAULT: it prints a stage only when the stage was slow
    # (>= SlowStageThreshold, 200 ms) or when GOTAVERN_STARTUP_TRACE is truthy. A green qualification boot is
    # fast, so with the default it prints nothing and this harness would keep reporting "no stage trace
    # exists" about a tree that has one -- a false statement in the one place a reader goes when a boot hangs
    # (docs/startup-state-machine.md section 5.2). Setting the variable turns printing ON and changes nothing
    # else; the count of stage lines is then REPORTED on every run, so the trace's presence is measured rather
    # than assumed, and a red run can quote the last stage that opened.
    # NEVER LAUNCH A DESKTOP BROWSER FROM A QUALIFICATION BOOT. The stock tree this script plants carries the
    # pinned fresh-install config, whose `browserLaunch.enabled` is true, so a boot without this flag asks the
    # product to open the developer's default browser. CI is headless and cannot see the window, which is exactly
    # why the flag has to be explicit here rather than left to the environment (the same class of defect the
    # operator reported from a probe run; tests/browser/browser-launch-gate.mjs now polices the JS probes).
    ( cd "$RUN_DIR" && export GOTAVERN_STARTUP_TRACE=1 && exec "$BIN" start --port "$PORT" --browserLaunchEnabled false ) >> "$LOG" 2>&1 &
    server_pid=$!
    echo "$server_pid" > "$WORK/server.pid"
}

# The tracer's line format, read from internal/app/startup_trace.go:96:
#   gotavern: startup stage <name> took <duration> (total <duration>)
# The tracer now emits the documented `startup.<stage>` token (startup.command-line ... startup.ready), and an
# older spelling is still counted, so neither format can leave the tally at zero while a trace is present.
stage_line_count() {
    grep -cE 'startup\.(begin|ready|[a-z_]+)|gotavern: startup stage ' "$1" 2>/dev/null || true
}

diagnose_hang() {
    # SIGQUIT is the Go runtime's dump request: it prints every goroutine stack and exits. That is the
    # only way to turn "it hung" into a name for what hung, and rule 24/section 5.2 want exactly this.
    echo "::group::goroutine dump (SIGQUIT)"
    if kill -QUIT "$server_pid" 2>/dev/null; then
        for _ in $(seq 1 40); do
            kill -0 "$server_pid" 2>/dev/null || break
            sleep 0.25
        done
        kill -9 "$server_pid" 2>/dev/null || true
    else
        echo "(the process was already gone, so no dump could be taken)"
    fi
    if grep -q 'goroutine ' "$LOG" 2>/dev/null; then
        sed -n '/goroutine /,$p' "$LOG" | head -120
        echo "--- the dump above names the blocked frames ---"
    else
        echo "(SIGQUIT produced no goroutine dump in the log)"
    fi
    echo "::endgroup::"
    echo "::group::startup stage trace"
    stages=$(stage_line_count "$LOG")
    echo "stage markers found in the log: ${stages:-0}"
    if [ "${stages:-0}" -eq 0 ]; then
        echo "NO STAGE TRACE EXISTS in this boot's log, although the harness requested one"
        echo "(GOTAVERN_STARTUP_TRACE=1). docs/startup-state-machine.md section 5.2 asks for named stages so a"
        echo "hang names itself; with none, this harness can only report the bound, the log and the goroutine"
        echo "dump. The absence is the finding, not a harness defect."
    else
        echo "--- the last stage lines the boot printed ---"
        grep -E 'startup\.(begin|ready|[a-z_]+)|gotavern: startup stage ' "$LOG" | tail -8
        echo "--- a hang here would name the stage that never printed ---"
    fi
    echo "::endgroup::"
    dump_context
}

wait_ready() {
    elapsed=0
    # 0.25 s poll steps up to the bound. The loop POLLS; it never sleeps and then assumes (rule 33).
    steps=$((READINESS_BOUND * 4))
    i=0
    while [ "$i" -lt "$steps" ]; do
        # READINESS IS AN HTTP ANSWER, NOT A LOG LINE. This used to accept the tracer's startup.ready marker as
        # an alternative signal, and that was wrong twice over: the marker is emitted just before Start returns
        # (the heartbeat is armed after it), so it can precede the listener accepting, and it left version.json
        # unwritten while the very next step assumed it had been fetched. Measured: run 40176412849 reported
        # "became ready within 30s via stdout stage marker startup.ready" and then died on
        # "cat: .../version.json: No such file or directory".
        #
        # A boot is ready when the port answers. The stage lines are kept for DIAGNOSIS -- stage_line_count and
        # diagnose_hang read them -- because a boot that never answers is exactly when a reader needs to know how
        # far it got.
        # READINESS IS "THE PORT ANSWERS", NOT "THE RESPONSE IS 200". A tree with user accounts enabled (the
        # Node-originated tree the packaged gate now qualifies carries TWO accounts and therefore
        # enableUserAccounts: true) answers /version with 403 until a login, identically on pinned and GoTavern.
        # A -f poll therefore called a CORRECTLY BOOTED, PARITY-MATCHING server "not ready" after 30 s (measured:
        # dropin-qualification run 41331924291, scenario 5/5, stage trace showed startup.ready at 60 ms while the
        # poll timed out). Any numeric status below 500 means the listener accepted and the HTTP stack answered,
        # which is what readiness means; the API smoke below logs in when it sees 401/403.
        # NO '|| echo 000' HERE: curl's -w ALREADY prints 000 on a connection failure, so appending another
        # 000 made the code "000000", which is numeric and below 500 and therefore reported a not-yet-listening
        # server as ready (measured: run 41333247151, scenario 1/4 "became ready ... HTTP 000000" followed by
        # curl exit 7 on the next request). On failure the substitution's status is non-zero, so set 000 once.
        code=$(curl -sS -m 2 -o "$WORK/version.json" -w '%{http_code}' "$BASE/version" 2>/dev/null) || code=000
        if [ "$code" != "000" ] && [ "$code" -lt 500 ]; then
            READY_CODE="$code"
            READY_SIGNAL="/version answered HTTP $code"
            return 0
        fi
        if ! kill -0 "$server_pid" 2>/dev/null; then
            READY_SIGNAL=""
            return 1
        fi
        sleep 0.25
        i=$((i + 1))
    done
    READY_SIGNAL=""
    return 2
}

echo "--- boot 1 (bound ${READINESS_BOUND}s, polling) ---"
start_server
ready_status=0
wait_ready || ready_status=$?
case "$ready_status" in
    0) ok "became ready within ${READINESS_BOUND}s via ${READY_SIGNAL}" ;;
    1)
        echo "::group::server log"
        cat "$LOG" 2>/dev/null || echo "(no log)"
        echo "::endgroup::"
        fail "the drop-in binary EXITED before becoming ready (layout $LAYOUT). That is the P0-B failure mode."
        ;;
    *)
        diagnose_hang
        fail "the drop-in binary did NOT become ready within ${READINESS_BOUND}s (layout $LAYOUT). Not retried with a longer bound: rule 33."
        ;;
esac
cat "$WORK/version.json" 2>/dev/null || true

# REPORTED, NOT ASSERTED, and the reason is stated rather than left implicit: the drop-in contract is that a
# stock tree boots and serves, not that the binary narrates its startup. Printing the count on every run is
# what makes "the stage trace is wired" a measurement instead of a reading of the source -- and a hang's red
# run repeats the same count plus the stages that did print (diagnose_hang).
boot1_stage_lines=$(stage_line_count "$LOG")
echo "startup stage lines in the boot-1 log: ${boot1_stage_lines:-0} (requested with GOTAVERN_STARTUP_TRACE=1; the tracer prints only stages slower than 200 ms by default)"

# --- 6. API smoke, through the browser's real CSRF handshake --------------------------------
node_stock_smoke() {
    proof=$(timeout 25 node "$REPO_ROOT/tools/node-stock-tree/check-dropin.mjs" "$BASE" "$TREE" "$NODE_STOCK_REPORT") ||
        { dump_context; fail "authenticated Node stock HTTP checks failed ($1, $LAYOUT)"; }
    ok "$1, authenticated Node stock: $proof"
}

if [ -n "$NODE_STOCK_REPORT" ]; then
    node_stock_smoke boot
elif [ "$SKIP_API_SMOKE" = "1" ]; then
    # A NAMED, NARROWER SCENARIO. The Node-originated tree has user accounts enabled, so the anonymous API smoke
    # this script runs against the derived trees does not apply; the scenario still asserts the packaged binary
    # BOOTS the real tree, stays ready, creates nothing undeclared and survives a restart. The account-enabled
    # API surface has its own differential (accounts-multi-user); this flag must not be used to hide an API
    # regression on a tree where the smoke DOES apply.
    echo "API smoke: SKIPPED by --skip-api-smoke (account-enabled Node-originated tree; boot/readiness/data-preservation/restart still asserted)"
else
COOKIES="$WORK/cookies.txt"
csrf_status=$(curl -sS -c "$COOKIES" -b "$COOKIES" -o "$WORK/csrf.json" -w '%{http_code}' "$BASE/csrf-token")
[ "$csrf_status" = "200" ] || fail "GET /csrf-token returned $csrf_status, so no authenticated smoke could run"
TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("token",""))' "$WORK/csrf.json")
[ -n "$TOKEN" ] || fail "GET /csrf-token returned no token"
ok "csrf handshake (/csrf-token 200, token ${#TOKEN} chars)"


post_json() { # $1 route, $2 body, $3 out file -> prints http status
    curl -sS -c "$COOKIES" -b "$COOKIES" -H "X-CSRF-Token: $TOKEN" -H 'Content-Type: application/json' \
         -d "$2" -o "$3" -w '%{http_code}' "$BASE$1"
}

# LOG IN WHEN THE TREE HAS ACCOUNTS. A tree whose config.yaml carries enableUserAccounts: true guards the API;
# the Node-originated tree is exactly that shape (two accounts). The pinned server creates its default account
# with an empty password (the generator logs in as default-user with ''), so the drop-in smoke logs in through
# the same /api/users/login route the frontend uses. When the tree has no accounts (the four derived-tree
# scenarios) /version already answered 200 and this block is skipped.
if [ "${READY_CODE:-200}" != "200" ]; then
    login_status=$(post_json /api/users/login '{"handle":"default-user","password":""}' "$WORK/login.json")
    if [ "$login_status" = "200" ]; then
        ok "logged in as default-user (tree has user accounts enabled; /version answered ${READY_CODE})"
    else
        dump_context
        fail "the tree requires a login (/version answered ${READY_CODE}) but POST /api/users/login as default-user returned $login_status"
    fi
fi

status=$(post_json /api/settings/get '{}' "$WORK/settings.json")
[ "$status" = "200" ] || { dump_context; fail "POST /api/settings/get = $status"; }
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert isinstance(d,dict) and d, "settings is not a non-empty object"' "$WORK/settings.json" \
    || { dump_context; fail "/api/settings/get did not return a settings object"; }
ok "settings readable ($(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$WORK/settings.json") keys)"

status=$(post_json /api/characters/all '{}' "$WORK/characters.json")
[ "$status" = "200" ] || { dump_context; fail "POST /api/characters/all = $status"; }
character_count=$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(len(d) if isinstance(d,list) else -1)' "$WORK/characters.json")
[ "$character_count" -ge 1 ] || { dump_context; fail "/api/characters/all returned no characters: the tree's seeded character was not read (layout $LAYOUT)"; }
ok "character list readable ($character_count character(s): $(python3 -c 'import json,sys; print(", ".join((c.get("name") or "?") for c in json.load(open(sys.argv[1]))))' "$WORK/characters.json"))"

status=$(post_json /api/chats/get '{"avatar_url":"default_Seraphina.png","file_name":"dropin-smoke"}' "$WORK/chat.json")
[ "$status" = "200" ] || { dump_context; fail "POST /api/chats/get = $status"; }
chat_lines=$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(len(d) if isinstance(d,list) else -1)' "$WORK/chat.json")
[ "$chat_lines" -eq 3 ] || { dump_context; fail "/api/chats/get returned $chat_lines line(s), expected 3 (1 header + 2 messages)"; }
ok "chat readable ($chat_lines lines, the seeded synthetic chat)"
fi

# --- 7. boot must not mutate what it does not own ------------------------------------------
ext_git_status > "$WORK/extstatus.after"
if diff -u "$WORK/extstatus.before" "$WORK/extstatus.after" > "$WORK/extstatus.diff"; then
    ok "every extension repository reports the same git status after boot"
else
    cat "$WORK/extstatus.diff" >&2
    fail "boot CHANGED an extension repository's git status (P0-C): see the diff above"
fi

ng_sockets=$(ss -tanp 2>/dev/null | grep -F "pid=$server_pid," | awk 'NR>1 {print $5}' | grep -vE '^(127\.0\.0\.1|\[::1\]|Local)' || true)
if [ -n "$ng_sockets" ]; then
    echo "$ng_sockets" >&2
    fail "the server holds a NON-loopback socket while booted, which is what an updater check would look like"
fi
ok "no non-loopback socket is held by the server (sampled: this is an observation, not a proof of absence)"

# --- 8. graceful shutdown, restart, persistence -------------------------------------------
echo "--- graceful shutdown ---"
shutdown_start=$(date +%s)
kill -TERM "$server_pid" 2>/dev/null || fail "could not signal the server to stop"
stopped=0
i=0
while [ "$i" -lt $((SHUTDOWN_BOUND * 4)) ]; do
    if ! kill -0 "$server_pid" 2>/dev/null; then stopped=1; break; fi
    sleep 0.25
    i=$((i + 1))
done
[ "$stopped" -eq 1 ] || { kill -9 "$server_pid" 2>/dev/null || true; dump_context; fail "the server did not exit within ${SHUTDOWN_BOUND}s of SIGTERM"; }
server_pid=""
ok "stopped gracefully in $(( $(date +%s) - shutdown_start ))s"

echo "--- boot 2 (restart, same tree) ---"
start_server
ready_status=0
wait_ready || ready_status=$?
if [ "$ready_status" -ne 0 ]; then
    diagnose_hang
    fail "the drop-in binary did not become ready on RESTART (layout $LAYOUT)"
fi
ok "restart became ready via ${READY_SIGNAL}"

if [ -n "$NODE_STOCK_REPORT" ]; then
    node_stock_smoke restart
elif [ "$SKIP_API_SMOKE" = "1" ]; then
    echo "restart chat read: SKIPPED by --skip-api-smoke (same reason as the API smoke)"
else
curl -sS -c "$COOKIES" -b "$COOKIES" -o "$WORK/csrf2.json" "$BASE/csrf-token" >/dev/null 2>&1 || true
TOKEN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("token",""))' "$WORK/csrf2.json")
[ -n "$TOKEN" ] || fail "the restarted server served no CSRF token"
status=$(post_json /api/chats/get '{"avatar_url":"default_Seraphina.png","file_name":"dropin-smoke"}' "$WORK/chat2.json")
[ "$status" = "200" ] || { dump_context; fail "after restart, POST /api/chats/get = $status"; }
chat_lines=$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(len(d) if isinstance(d,list) else -1)' "$WORK/chat2.json")
[ "$chat_lines" -eq 3 ] || { dump_context; fail "after restart the chat has $chat_lines line(s), expected 3: persistence did not survive"; }
ok "chat survived the restart ($chat_lines lines)"
fi

kill -TERM "$server_pid" 2>/dev/null || true
i=0
while [ "$i" -lt $((SHUTDOWN_BOUND * 4)) ]; do kill -0 "$server_pid" 2>/dev/null || break; sleep 0.25; i=$((i + 1)); done
kill -9 "$server_pid" 2>/dev/null || true
server_pid=""

# --- mutation of the SEEDED USER DATA -------------------------------------------------------
# THE PRECISE CLAIM, because the first version of this check was wrong. It filtered a hand-written
# list of "volatile" paths out of both sides and then diffed; the first CI run failed on six `+` lines
# -- `_storage/<hash>`, `content.log`, `default-user/content.log`, `cookie-secret.txt`,
# `default-user/stats.json`, `default-user/sysprompt/.migrated` -- every one of them a file the boot
# CREATED, and not a single `-` line anywhere. Calling that "boot rewrote user data" was false: it
# conflated creation with mutation, and the fix is to state each claim separately, since each fails for
# its own reason (AGENTS verification rule 7).
#
#   MODIFIED  a file that existed before exists after with a different hash   -> FAIL (rule 27)
#   DELETED   a file that existed before is gone                              -> FAIL (rule 28)
#   CREATED   a file that did not exist before                                -> REPORTED, and split into
#                                                                              declared/undeclared
# The third is not a failure: docs/startup-state-machine.md §3 declares exactly which files a boot
# writes. But it is not silence either -- the creations are printed, and one that §3 does not declare is
# flagged, because an undeclared write is the shape of the side effect rule 27 forbids.
hash_tree "$TREE/data" > "$WORK/data.after"
if [ "$LAYOUT" = "cwd-root" ]; then
    python3 - "$WORK/data.before" "$WORK/data.after" <<'PYEOF'
import re, sys

def load(path):
    table = {}
    for line in open(path, "r", encoding="utf-8", errors="surrogateescape"):
        line = line.rstrip("\n")
        if not line:
            continue
        digest, name = line.split("  ", 1)
        table[name] = digest
    return table

before, after = load(sys.argv[1]), load(sys.argv[2])
modified = sorted(p for p in before if p in after and before[p] != after[p])
deleted = sorted(p for p in before if p not in after)
created = sorted(p for p in after if p not in before)

# The startup writes docs/startup-state-machine.md §3 declares. Anything created outside this set is
# named as UNDECLARED -- it does not fail the run (the run is about whether the tree still works), but it
# is the line a reader has to be able to see.
declared = re.compile(
    r"/(heartbeat\.json|content\.log|cookie-secret\.txt|stats\.json|_stats[^/]*\.json"
    r"|\.cookie-secret[^/]*|sysprompt/\.migrated|access\.log)$"
    r"|/backups/settings_"
    r"|/_storage/")
undeclared = [p for p in created if not declared.search(p)]

print(f"user data: {len(before)} files before, {len(after)} after "
      f"({len(modified)} modified, {len(deleted)} deleted, {len(created)} created)")
for path in created:
    print(f"  created{'':<2} {'declared ' if declared.search(path) else 'UNDECLARED'} {path}")
for path in modified:
    print(f"  MODIFIED  {path}\n     before {before[path]}\n     after  {after[path]}")
for path in deleted:
    print(f"  DELETED   {path}")

if modified or deleted:
    sys.exit(1)
PYEOF
    data_status=$?
    if [ "$data_status" -ne 0 ]; then
        fail "boot MODIFIED or DELETED user data that was already on disk (rules 27 and 28); the list is above"
    fi
    ok "no pre-existing user file was modified or deleted by two boots and a restart; every file the boot created is listed above"
else
    # THE FIRST VERSION OF THIS BRANCH ASSERTED THE WRONG THING, and the measurement is the reason it
    # was wrong: it required the tree's data root to be untouched, on the derived expectation that pinned
    # resolution is CWD-relative (`docs/startup-state-machine.md` §4 claims CWD selects the config/data
    # tree). The run showed the opposite -- the API smoke under a foreign CWD returned the tree's seeded
    # character and its 3-line chat, and the boot wrote `_storage/<hash>`, `content.log`,
    # `cookie-secret.txt` and a settings backup INTO THE TREE. So the runtime root followed the tree (the
    # install root), not the CWD.
    #
    # That behaviour is good for a drop-in user -- launching from elsewhere still finds their data -- but
    # it means the claim this layout can make is "it uses the tree whatever the CWD", not "it leaves the
    # tree alone". The assertions are therefore the same three the cwd-root layout makes, plus a printed
    # listing of the foreign directory so the other half (did it ALSO create a second root?) is visible
    # rather than assumed.
    echo "--- foreign CWD contents after the run ---"
    find "$RUN_DIR" -maxdepth 2 -mindepth 1 -printf '  %y %p\n' | LC_ALL=C sort | head -40
    if [ -n "$NODE_STOCK_REPORT" ]; then
        [ -z "$(find "$RUN_DIR" -mindepth 1 -print -quit)" ] || fail "foreign working directory became a second runtime tree"
        ok "foreign working directory stayed empty"
    fi

    echo "user data under the tree: $(wc -l < "$WORK/data.before") files before, $(wc -l < "$WORK/data.after") after"
    if diff -u "$WORK/data.before" "$WORK/data.after" > "$WORK/data.diff"; then
        ok "the tree's data root is byte-identical after both starts"
    else
        # A `-` line (other than the `---` header) is a pre-existing file that changed or vanished; an
        # `+` line alone is a creation, which the diff above lists by name.
        removed_lines=$(grep -c '^-[^-]' "$WORK/data.diff" || true)
        echo "::group::data diff"
        cat "$WORK/data.diff"
        echo "::endgroup::"
        if [ "${removed_lines:-0}" -gt 0 ]; then
            fail "under a foreign CWD the boot changed or removed ${removed_lines} pre-existing file(s) in the tree's data root"
        fi
        ok "under a foreign CWD only runtime files were CREATED in the tree's data root, listed above"
    fi
fi

# --- config.yaml: the P0-C mechanism --------------------------------------------------------
# docs/startup-state-machine.md §3 names this as the dangerous row for a drop-in user: a stock
# `config.yaml` that lacks any key the pinned defaults contain is REWRITTEN on first boot, and the pinned
# defaults carry `extensions.autoUpdate: true`, so the rewrite is what turns auto-update on without the
# user asking. ARCHITECTURE.md §34.2 makes "a config that parses is not rewritten on boot" the contract.
#
# The tree's config is the pristine pinned default, which already holds every key, so here the assertion
# has teeth only in one direction -- but it is exactly the direction a future `mergeDefaults` regression
# would break, and the diff names every changed key rather than a count.
if [ "$LAYOUT" = "cwd-root" ]; then
    if diff -u "$WORK/config.before" "$TREE/config.yaml" > "$WORK/config.diff"; then
        ok "config.yaml was NOT rewritten by two boots (ARCHITECTURE.md section 34.2)"
        if [ "$CONFIG_MODE" = "minimal" ]; then
            fail "the minimal config was NOT rewritten, so this scenario cannot be measuring the mergeDefaults path it exists for"
        fi
    else
        echo "::group::config.yaml diff (before -> after boot)"
        cat "$WORK/config.diff"
        echo "::endgroup::"
        echo "MEASURED: boot rewrote config.yaml: $(grep -c '^+' "$WORK/config.diff") lines added, $(grep -c '^-' "$WORK/config.diff") removed (diff headers included)."
        # THE P0-C ASSERTION, and it is the reason the minimal variant exists. docs/startup-state-machine.md
        # section 3: the rewrite merges the pinned defaults, and the pinned defaults carry
        # extensions.autoUpdate: true. ARCHITECTURE.md section 34.3 makes OFF the contract even though it
        # diverges from pinned. The user's config said false; if the rewrite says true, the user's
        # "I never enabled auto-update" complaint reproduces HERE, on the shipped layout.
        auto_update=$(awk '/^extensions:/{inside=1; next} inside && /^[^[:space:]]/{inside=0} inside && /autoUpdate:/{print $2; exit}' "$TREE/config.yaml")
        echo "MEASURED: extensions.autoUpdate after boot = ${auto_update:-<absent>}"
        if [ "${auto_update:-}" != "false" ]; then
            fail "the config rewrite turned extensions.autoUpdate into '${auto_update:-<absent>}' although the user's config said false (rule 26: ambiguous and merge-written values resolve to OFF)"
        fi
        if [ "$CONFIG_MODE" = "minimal" ]; then
            ok "a used config was rewritten by startup (section 3's declared behaviour) but kept extensions.autoUpdate: false"
        else
            fail "boot rewrote a config.yaml that already parsed (ARCHITECTURE.md section 34.2)"
        fi
    fi
fi
hash_tree "$TREE/public/scripts/extensions" > "$WORK/extensions.after"
if diff -u "$WORK/extensions.before" "$WORK/extensions.after" > "$WORK/extensions.diff"; then
    ok "extensions/** is byte-identical after two boots and a restart"
else
    cat "$WORK/extensions.diff" >&2
    fail "boot modified files under extensions/**"
fi

echo "=== layout $LAYOUT: $PASSES checks passed ==="
if [ "$KEEP" -eq 0 ]; then
    # The tree is kept on failure (the caller wants it) and removed on success to save runner disk.
    rm -rf "$TREE" "$RELEASE"
fi
