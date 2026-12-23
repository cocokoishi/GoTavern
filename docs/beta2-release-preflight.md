# Beta 2 release preflight

The ordinary validation branch checks the active 1.19.1 runtime and a
[scoped evidence ledger](compatibility-matrix-1.19.1.md). It does not authorize
a release.

The Beta 2 build requires its own matrix-produced Linux, Windows and macOS
ARM64 archives to boot on native runners. Publication checks the receipts
against the actual commit and archive bytes. The archive results, the
14 required same-commit workflows, and the protected digest of an independently
verified mixed-workload report are separate requirements. For this policy the
protected value is `beta2-mixed-work-v2:COMMIT:LINUX_AMD64_BINARY_SHA256:RAW_REPORT_SHA256`.
A maintainer independently validates the actual schema-5 report and its bytes
before recording the value; the tag checks this binding, not the raw report.
Legacy triples and smoke reports do not qualify.

Dispatch `m5-measurements.yml` with `which=beta2-mixed` and `soak_minutes=60` for the candidate.
The run builds the stamped Linux binary from the exact checkout. It checks the workload report
and separately checks restart on another eight-account tree. Download
`beta2-mixed-work`, verify its Actions ZIP digest and the enclosed checksums, compare the
binary digest with `./gotavern` from the independent release rehearsal, then run
`node tests/perf/verify-beta2-soak.mjs soak.json "$SHA" "$BINARY_SHA256"`.
Review the counters and resource samples before binding the bytes. The job has no
write permissions and cannot set the protected attestation.

Do not tag an ordinary preview. A short diagnostic, a run on a different
commit, or a partial report cannot satisfy the continuous test. Complete any
candidate changes before binding the report to the final Linux amd64 build.

For Beta 2, dispatch `smoke-metrics.yml` with `beta2_package: true` on the final
commit. A scheduled or generic benchmark is not proof about the published bytes.
If repeating the dispatch, run the complete workflow, including the paired job.
The tag takes the successful dispatch selected by the same-SHA gate and checks
the run attempt, stock identity, raw measurements and SHA-256 of the executable
inside its own Linux amd64 archive. To repeat this check before tagging, run
`GITHUB_REPOSITORY=cocokoishi/GoTavern bash scripts/check-beta2-paired-archive.sh COMMIT RELEASE_LINUX_TAR VERIFIED_RELEASE_EVIDENCE OUTPUT`
with the final dry-run archive and unified same-SHA evidence from the live verifier.

## Pre-tag rehearsal

The hosted read-only path runs after the 14 required dispatches, the release rehearsal and the
mixed workload finish at one SHA. Dispatch `m5-measurements.yml` on that SHA with
`which=beta2-preflight`, `rehearsal_run` set to the release rehearsal's numeric ID and
`mixed_run` set to the independent workload's numeric ID. The [checker](../scripts/beta2-preflight.sh)
downloads the two artifacts by ID, verifies the Actions digests and member lists, compares
the Linux binary to the raw workload and restart reports, and runs the live manifest and
paired measurement checks. Inspect the `beta2-preflight` artifact and the original workload
before recording the protected digest. The workflow cannot set that value or publish a release.

For a manual check on Linux, first finish the same-commit
gate wave and the branch dispatch of `release.yml` with `ref` set to that
commit and `candidate_version=v0.1.0-beta.2`. On Linux, in a checkout at
that exact SHA, with a read-only GitHub token available to both commands:

```sh
export GITHUB_REPOSITORY=cocokoishi/GoTavern
# SHA is the candidate and DRY_RUN is the successful branch dispatch's numeric run ID.
test "$(git rev-parse HEAD)" = "$SHA"
gh run download "$DRY_RUN" --repo "$GITHUB_REPOSITORY" --name gotavern-linux-amd64.tar.gz --dir "$OUT"
node scripts/verify-release-gates.mjs --sha "$SHA" --manifest docs/release-manifest.json \
  --release-evidence-out "$OUT/release-evidence.json"
bash scripts/check-beta2-paired-archive.sh "$SHA" "$OUT/gotavern-linux-amd64.tar.gz" \
  "$OUT/release-evidence.json" "$OUT/verified-q22.json"
```

Set `OUT` to a fresh output directory and provide `GH_TOKEN` (Actions read).
The check needs the original, unexpired Q22 artifact: it verifies the
Actions ZIP digest before reading the report and records the immutable
artifact ID, ZIP digest, original report SHA and rehearsal archive SHA.
An offline `--runs-json` fixture is not eligible. The tag repeats this
check against its own archive, which may have different container bytes.

## Verify the public downloads

After publication or a channel change, run [the install check](../.github/workflows/release-install-smoke.yml)
with `version=v0.1.0-beta.2`. Review the six checksums, the Linux and Windows
installer results and the tokenizer responses. Confirm the default installer
selects the current stable release. For the promoted Beta 2 tag, both the
explicit and unpinned installs must retrieve the same build.

When the versioned image is available, run [the published extension check](../.github/workflows/published-extension-smoke.yml)
with `tag=v0.1.0-beta.2`. It verifies the downloaded Linux archive against
both the asset digest and the release checksum, then runs the 20 locked
extensions on that binary and on pinned Node. Inspect the
`published-extension-smoke-linux` reports. The container job boots the
published image and checks the versioned tag and the stable alias. Record
both workflow links alongside the candidate results so readers can tell
which checks used the published files.
