# Cross-platform runtime checks

## Beta 2 preview: native Linux and Windows ARM64

[Preview run 48206370162](https://github.com/cocokoishi/GoTavern/actions/runs/48206370162)
built and extracted packages at commit `5458a437f5665fb288b75fb457a2f8d0b6ffe633`.
Both packages booted on native ARM64 runners.

| Runner | Verified by the packaged binary |
|---|---|
| [Linux ARM64](https://github.com/cocokoishi/GoTavern/actions/runs/48206370162/job/147971172721) | Stock 1.19.1 version response and bundled JS, installed tokenizers, and 792 tracked files against the pinned Node checkout |
| [Windows ARM64](https://github.com/cocokoishi/GoTavern/actions/runs/48206370162/job/147971173233) | ARM64 host and PowerShell process, release-layout tokenizers, stock version and JS responses, and a Unicode preference read back through the API and from disk |

The [runtime receipts](../tests/compat/evidence/native-arm64-preview-5458.json) identify
the exact preview commit and jobs. These were preview archives, not the archive set
that ships at release. A release run must still test the archives it actually built
and satisfy its separate same-commit and duration gates.

### Apple Silicon preview

[Job 147974099130](https://github.com/cocokoishi/GoTavern/actions/runs/48207234248/job/147974099130)
repeated the package boot on native macOS ARM64 at preview commit
`3ff359d8d0cbcdff420993cf626a8c4c6d0e94a0`. Its
[receipt](../tests/compat/evidence/native-macos-arm64-preview-3ff359.json) records
the same stock version and JS bundle, installed tokenizers, and all 792 stock
tree comparisons. It does not cover the third-party extension lifecycle or
qualify a later release archive.

## Historical release workflow


`release.yml` builds six archives. Before this gate, the release matrix said only linux/amd64 and windows/amd64 were
executed; linux/arm64, darwin/amd64, darwin/arm64 and windows/arm64 were **BUILT + ARCHIVE-INSPECTED only**. That was
accurate — the repository had no runner of those shapes — but "cross-compiled" is not "runtime-qualified", and a
release that ships an archive nobody has ever run cannot claim it works.

The earlier gate ran the archives **the release build itself produced** on these platforms:

| target | how it executes | where |
|---|---|---|
| linux/arm64 | the archive is extracted, `gotavern version` runs, the server boots and its `/version` is polled **inside an arm64 container under QEMU** | `execute-linux-arm64` (ubuntu-24.04, `docker/setup-qemu-action`) |
| darwin/amd64 | the archive is extracted, `gotavern version` runs, the server boots and its `/version` is polled | `execute-darwin-amd64` (macos-15-intel) |
| darwin/arm64 | same, on native arm64 | `darwin-arm64-recorded-downgrade` (recorded platform limitation; execution not qualified) |
| windows/arm64 | **Not executed in that run**; a Windows ARM64 runner was unavailable at the time | `windows-arm64-boundary` asserts the boundary text stays "NOT EXECUTED" with its reason, and fails if the matrix ever claims execution without a gate |

The jobs download the build artifact by archive name, so the executed bytes are the ones the build job inspected and
the publish job would upload. `publish` **needs** all of `execute-linux-arm64`, `execute-darwin-amd64`,
`darwin-arm64-recorded-downgrade` and `windows-arm64-boundary`: a release whose non-x64 archives were never executed cannot
publish.

## What is asserted

For every executed target:
1. the archive extracts and contains an executable `gotavern` (mode bits asserted for tar archives);
2. `gotavern version` runs on the target and identifies GoTavern;
3. the server **boots from a clean tree** and answers `GET /version` within a bounded poll;
4. the historical answer reports the pin for that run (`pkgVersion: 1.19.0`);
5. for linux/arm64 the emulation itself is proven first: the container reports `uname -m` = `aarch64`, and the
   readiness poll runs in the same network namespace as the server (a container-local 127.0.0.1 listener is NOT
   reachable through a published port — measured, and the reason the first version failed while the server log said
   `listening on IPv4: 127.0.0.1:8831`).

## Evidence

`GoTavern Release` workflow-dispatch dry run **41381018237** (success, head `cef6113`) is the first run where all five
jobs pass:

- `execute-linux-arm64`: `emulated container uname -m: aarch64`, `ok: linux/arm64 archive executed under QEMU and
  answered /version with the pinned version`;
- `execute-darwin-amd64`: `ok: darwin/amd64 archive executed on x86_64 and answered /version`;
- `darwin-arm64-recorded-downgrade`: `recorded-downgrade: arm64 Mach-O proof, build contract, and the recorded platform refusal; runtime execution NOT qualified`;
- `windows-arm64-boundary`: `ok: windows/arm64 is still BUILT + ARCHIVE-INSPECTED only, with the reason recorded`.

The release matrix's `execution:` strings were updated to those tiers **after** this run, and the release workflow's
publish job now depends on these jobs, so the tier and the evidence travel with the release. The earlier dry runs
that produced the fixes are named in the commits: `41380145859` (no binfmt registered), `41380360154` (case-sensitive
`gotavern` grep), `41380701749` (host curl against container-local loopback).

## Historical Windows boundary

That run only built and inspected Windows ARM64. Its `windows-arm64-boundary` job
checked that the release matrix did not imply native execution. The native preview
above runs on Windows itself and does not retroactively change the old evidence.
