#!/usr/bin/env bash
# Read-only check of the rehearsed archive, the independently produced
# reports and the live manifest. This process has no publication secret.
set -euo pipefail
[[ $# == 3 && $1 =~ ^[1-9][0-9]*$ && $2 =~ ^[1-9][0-9]*$ && $1 != "$2" ]] || {
    echo "Usage: beta2-preflight.sh RELEASE_DISPATCH MIXED_DISPATCH NEW_OUTPUT_DIRECTORY" >&2
    exit 2
}
release=$1 mixed=$2 out=$3
repo=${GITHUB_REPOSITORY:?}
sha=$(git rev-parse HEAD)
test "$sha" = "${GITHUB_SHA:?}"
test -z "$(git status --porcelain --untracked-files=no)"
mkdir -- "$out"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

# Fetch the ZIP by immutable id and allow only the named regular files.
# The release run must be a rehearsal on this checkout, never a tag push.
download() {
    local run=$1 workflow=$2 name=$3 receipt=$4
    shift 4
    local attempt repo_id id digest
    echo "Checking $workflow run $run, artifact $name"
    gh api "repos/$repo/actions/runs/$run" > "$tmp/run.json"
    read -r attempt repo_id < <(jq -er --arg repo "$repo" --arg sha "$sha" --arg run "$run" --arg file "$workflow" '
        select(.head_sha == $sha and (.id|tostring) == $run and .path == (".github/workflows/" + $file)
            and .event == "workflow_dispatch" and .status == "completed" and .conclusion == "success"
            and .repository.full_name == $repo and .head_repository.id == .repository.id and .run_attempt > 0)
        | [.run_attempt, .repository.id] | @tsv' "$tmp/run.json") || {
        echo "Refusing $workflow run $run. Expected a successful same-repository dispatch at $sha." >&2
        return 1
    }
    gh api "repos/$repo/actions/runs/$run/artifacts?name=$name&per_page=100" > "$tmp/artifacts.json"
    jq -e --argjson run "$run" --argjson attempt "$attempt" --argjson repo "$repo_id" --arg sha "$sha" --arg name "$name" '
        select(.total_count == 1 and (.artifacts|length) == 1) | .artifacts[0]
        | select(.name == $name and .expired == false and (.expires_at|fromdateiso8601) > now
            and .workflow_run.id == $run and .workflow_run.head_sha == $sha
            and .workflow_run.repository_id == $repo and .workflow_run.head_repository_id == $repo
            and .id > 0 and (.digest|test("^sha256:[0-9a-f]{64}$")))
        | {id, name, digest, run: $run, attempt: $attempt, commit: $sha}' "$tmp/artifacts.json" > "$out/$receipt"
    id=$(jq -er .id "$out/$receipt")
    digest=$(jq -er .digest "$out/$receipt")
    gh api "repos/$repo/actions/artifacts/$id/zip" > "$tmp/download.zip"
    test "sha256:$(sha256sum "$tmp/download.zip" | cut -d' ' -f1)" = "$digest" || {
        echo "Actions ZIP digest mismatch for $name" >&2
        return 1
    }
    python3 - "$tmp/download.zip" "$tmp" "$@" <<'PY'
from zipfile import ZipFile
from pathlib import Path
from sys import argv
from shutil import copyfileobj
with ZipFile(argv[1]) as archive:
    if sorted(archive.namelist()) != sorted(argv[3:]):
        raise SystemExit('unexpected, missing or repeated archive member')
    for name in argv[3:]:
        with archive.open(name) as src, (Path(argv[2]) / name).open('xb') as dst:
            copyfileobj(src, dst)
PY
}

file=gotavern-linux-amd64.tar.gz
download "$release" release.yml "$file" rehearsal.json "$file"
download "$mixed" m5-measurements.yml beta2-mixed-work mixed.json \
    checksums.txt restart.json soak.json subject.txt version.json
archive="$tmp/$file"
test "$(tar -tzf "$archive" | grep -Fxc './gotavern')" = 1
binary=$(tar -xOzf "$archive" ./gotavern | sha256sum | cut -d' ' -f1)
attempt=$(jq -er .attempt "$out/mixed.json")
printf 'commit=%s\nbinary=%s\nrun=%s\nattempt=%s\n' "$sha" "$binary" "$mixed" "$attempt" | cmp - "$tmp/subject.txt"
# Use a fixed list. Never let a downloaded checksum file choose local paths.
(cd "$tmp" && sha256sum version.json subject.txt soak.json restart.json | cmp - checksums.txt)
jq -e --arg pin "$(cat upstream/SILLYTAVERN_COMMIT)" --arg version "$(cat upstream/SILLYTAVERN_VERSION)" '
    .gotavern_version == "v0.1.0-beta.2" and .sillytavern_version == $version and .sillytavern_commit == $pin
' "$tmp/version.json" >/dev/null
node tests/perf/verify-beta2-soak.mjs "$tmp/soak.json" "$sha" "$binary" | tee "$out/verified-soak.json"
node --input-type=module - "$tmp/restart.json" "$binary" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyRestartReport } from './tests/perf/restart-custody.mjs';
const restart = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(restart.status, 'passed');
assert.equal(restart.binaryHash, process.argv[3]);
verifyRestartReport(restart);
JS
cp "$tmp/checksums.txt" "$out/mixed-checksums.txt"
node scripts/verify-release-gates.mjs --sha "$sha" --manifest docs/release-manifest.json \
    --release-evidence-out "$out/release-evidence.json" --release-evidence-md-out "$out/release-evidence.md"
bash scripts/check-beta2-paired-archive.sh "$sha" "$archive" "$out/release-evidence.json" "$out/verified-q22.json"
echo "Verified same-commit dispatches, Linux binary, mixed workload, restart and paired measurements."
