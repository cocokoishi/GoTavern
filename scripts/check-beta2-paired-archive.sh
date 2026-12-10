#!/usr/bin/env bash
# Read-only preflight/tag check. Use the *selected* same-SHA successful dispatch, never a latest branch artifact.
set -euo pipefail
[[ $# == 4 && "$1" =~ ^[0-9a-f]{40}$ ]] || { echo 'usage: check-beta2-paired-archive.sh COMMIT RELEASE_LINUX_TAR VERIFIED_RELEASE_EVIDENCE OUTPUT' >&2; exit 2; }
sha=$1; archive=$2; evidence=$3; output=$4
repo=${GITHUB_REPOSITORY:?must specify the GitHub repository}
root=$(cd "$(dirname "$0")/.." && pwd -P)
[[ "$(git -C "$root" rev-parse HEAD)" == "$sha" ]] || { echo 'candidate is not checked out' >&2; exit 1; }
run=$(jq -er --arg sha "$sha" --arg repo "$repo" '
  select(.publishable == true and has("runsFixture") and .runsFixture == null and .judgedSha == $sha and .repo == $repo)
  | [.gates[] | select(.workflow == "GoTavern smoke metrics" and .event == "workflow_dispatch"
      and .verdict == "success" and .headSha == $sha)]
  | select(length == 1) | .[0].runId | tostring | select(test("^[1-9][0-9]*$"))
' "$evidence")
# Independently check the Actions run identity and attempt so a previous attempt cannot provide this measurement.
read -r attempt repo_id < <(gh api "repos/$repo/actions/runs/$run" | jq -er --arg sha "$sha" --arg repo "$repo" --arg run "$run" '
  select((.id|tostring) == $run and .head_sha == $sha and .repository.full_name == $repo
    and .path == ".github/workflows/smoke-metrics.yml" and .event == "workflow_dispatch"
    and .status == "completed" and .conclusion == "success")
  | [(.run_attempt|tostring), (.repository.id|tostring)]
  | select(all(.[]; test("^[1-9][0-9]*$"))) | @tsv
')
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
# Read immutable ZIP bytes by the unique artifact ID, not by re-resolving its name.
# Actions identifies the enclosing run (not attempt) on an artifact; the raw report
# separately identifies the measured attempt and must equal the current REST attempt.
gh api "repos/$repo/actions/runs/$run/artifacts?name=q22-paired-benchmark&per_page=100" > "$tmp/artifacts.json"
read -r artifact_id digest expires < <(jq -er --arg run "$run" --arg sha "$sha" --arg repo_id "$repo_id" '
  select(.total_count == 1 and (.artifacts|length) == 1) | .artifacts[0]
  | select(.name == "q22-paired-benchmark" and .expired == false and (.expires_at|fromdateiso8601) > now
    and (.workflow_run.id|tostring) == $run and .workflow_run.head_sha == $sha
    and (.workflow_run.repository_id|tostring) == $repo_id and (.workflow_run.head_repository_id|tostring) == $repo_id
    and (.id|tostring|test("^[1-9][0-9]*$")) and (.digest|test("^sha256:[0-9a-f]{64}$")))
  | [(.id|tostring), .digest, .expires_at] | @tsv
' "$tmp/artifacts.json")
gh api "repos/$repo/actions/artifacts/$artifact_id/zip" > "$tmp/report.zip"
actual="sha256:$(sha256sum "$tmp/report.zip" | cut -d' ' -f1)"
[[ "$actual" == "$digest" ]] || { echo 'Actions artifact ZIP digest mismatch' >&2; exit 1; }
[[ "$(unzip -Z -1 "$tmp/report.zip")" == 'q22-paired-benchmark.json' ]] || { echo 'expected one Q22 report in artifact' >&2; exit 1; }
unzip -p "$tmp/report.zip" q22-paired-benchmark.json > "$tmp/q22-paired-benchmark.json"
binary=$(tar -xOzf "$archive" ./gotavern | sha256sum | cut -d' ' -f1)
node "$root/tools/record-perf-baseline.mjs" --q22 "$tmp/q22-paired-benchmark.json" --no-host \
  --run-id "$run" --commit "$sha" --beta2-run-attempt "$attempt" --beta2-linux-sha256 "$binary" --out "$tmp/verified.json"
# Preserve byte-level provenance; the benchmark measures the executable, not the container format.
archive_hash=$(sha256sum -- "$archive" | cut -d' ' -f1)
raw_hash=$(sha256sum "$tmp/q22-paired-benchmark.json" | cut -d' ' -f1)
jq --arg archive "$archive_hash" --arg raw "$raw_hash" --arg attempt "$attempt" \
  --arg id "$artifact_id" --arg digest "$digest" --arg expires "$expires" --arg repo "$repo" \
  '.provenance.archiveBinding = {asset:"gotavern-linux-amd64.tar.gz",archiveSha256:$archive,
    member:"./gotavern",rawQ22Sha256:$raw,runAttempt:$attempt,
    actionsArtifact:{repository:$repo,id:$id,digest:$digest,expiresAt:$expires}}' "$tmp/verified.json" > "$output"
