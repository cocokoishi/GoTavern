# Performance baseline and verification

The [published record](../tests/perf/q22-baseline.json) contains the paired report and the release workflow's verification of the exact Linux executable. See [docs/performance.md](performance.md) for the measured values and [the figure notes](assets/benchmark.svg.provenance.md) for the two charts.

## 1. The committed artifact

| Field | Value |
|---|---|
| Measurement | [run `51182500941`](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941), attempt `1` |
| Commit | `75506bc7cf3cfee6e8c72f1be5e5e68ca89336ee` |
| Upstream | SillyTavern 1.19.1 at `82b64a45c34facbc98ff4b9f33c067d3ccab6a17` |
| Runner | `ubuntu26` image `20261214.36.1`, Linux x64, 4 vCPU, 16,463,368,192 B RAM |
| Tools | Node v24.24.0 and Go 1.27.3 |
| Executable | `./gotavern` in `gotavern-linux-amd64.tar.gz`, SHA-256 `31e265fb49a1f1c069e267ae1e38e25ca7ea127057591563b662605985b3bbb8` |
| Configuration | SHA-256 `1e62592d24062e2badd3207e419e5bff5a0b469541ec97edbb8c691ee22e2b2f` |
| Report | `q22-paired-benchmark.json`, SHA-256 `656e1e0116b64559f96b24ccce4811a29e08ea7e2e632ab437d11d9c498b6b8b` |
| Measurement archive | Actions artifact `17602660487`, `sha256:8054312d64df6f0ac61bf37c40c5c69235560d2cafb0cde25e081dff97d7af17` |
| Release verification | [run `51217868511`](https://github.com/cocokoishi/GoTavern/actions/runs/51217868511), `beta2-verified-q22` |

Go and host metadata come from the paired job. The harness records the version in the executable, the Git revision and the clean-tree flag. It leaves `GOMAXPROCS` unset and does not record its effective value. The [older record](../tests/perf/q22-baseline-1.19.0.json) keeps its original provenance.

## 2. Units

Use milliseconds and decimal MB. One MB is 1,000,000 bytes. Calculate each ratio from the original measurements before rounding the displayed values. The chart labels the direction and draws the axes from zero.

## 3. Method

The [paired driver](../tests/perf/q22-paired-benchmark.mjs) performs **3 alternating rounds × 30 sequential requests per path**.
Both processes get fresh data and the same explicit configuration. Go starts first in the middle round. Node starts first in the other two. The configuration requests loopback listening, skips content checks and disables automatic connection, browser launch, accounts, extensions and automatic model downloads.

For each round the driver waits for a direct 200 with the pinned `/version` identity. It reads `VmRSS` from `/proc` at readiness and after the requests to `/version` and `/`. The clock for each request stops after the complete HTTP entity has arrived. The [response checks](../tests/perf/q22-evidence.mjs) validate the status, media type, version identity or exact HTML digest.

Both subjects then run independently over a new data directory for ten minutes. Each window contains 20 samples, 30 seconds apart. Each sample includes 20 sequential version requests. Elapsed time uses a monotonic clock after readiness. Drift is the last sample minus the first.

## 4. Which results appear where

The [README](../README.md#performance), [detailed results](performance.md) and two figures use the same raw observations. The chart offers a short comparison and the tables retain readable values on narrow screens. Older and in-process results are labelled separately.

## 5. Current metric coverage

| Measure | Evidence | Boundary |
|---|---|---|
| Cold process start | Time to a verified version response | Filesystem caches can stay warm |
| Resident memory | Two process samples per round and a separate drift series | No peak estimate |
| HTTP latency | Medians for both routes and version p95 | No throughput limit or p99 guarantee |
| CPU and allocation costs | Separate [handler experiments](beta2/performance.md) | The paired report records elapsed time |
| File descriptors and memory over time | [Eight-account run](beta2/same-sha-evidence.md) and bounded version windows | Slower leaks can escape detection |
| Browser and provider behavior | [UI and wire comparisons](beta2/oracle.md) | No inference latency or device rendering budget |

## 6. Workload coverage

Read the [card and compressed-response measurements](beta2/performance.md) for larger application workloads. The separate [mixed workload](beta2-release-preflight.md) verifies sustained writes, on-disk state and restarts with eight synthetic accounts. Extension lifecycle and cancellation checks establish the behavior of the named cases. They do not measure model speed or the scalability of an external provider.

## 7. The gate

[Release verification](../scripts/check-beta2-paired-archive.sh) looks up the same-commit run and attempt, checks its ZIP digest and single-file contents, hashes the executable inside the actual distributed archive and passes the measurements to the [recorder](../tools/record-perf-baseline.mjs). It refuses a different process, toolchain identity, startup profile, subject order or incomplete series.

[Documentation checks](../tools/check-perf-docs.mjs) compare the generated charts, labels, tables, units and citations. The [negative controls](../tests/perf/q22-record-baseline.test.mjs) include a reordered measurement with identical summary numbers. The [browser check](../scripts/check-paired-docs.sh) also exercises a deliberate font regression on a disposable SVG.

## 8. Update procedure

1. Run `GoTavern smoke metrics` with `beta2_package=true` at the release commit. Keep the original `q22-paired-benchmark` and `q22-figures` artifacts and their digest metadata.
2. Check the [release preflight](beta2-release-preflight.md). After the tag workflow succeeds, download its `beta2-verified-q22` artifact. Check the ZIP digest, the public archive checksum and the SHA-256 of `./gotavern`. Verify the wrapper against the original report and the correct run attempt. A rehearsal and a tag can have different tar headers.
3. Copy the verified wrapper to `tests/perf/q22-baseline.json`. Preserve the previous artifact for historical comparisons. Use the paired figures only if the documented generator reproduces them from this wrapper.
4. Update both README files, chart provenance and the two performance guides in one commit. Keep absolute numbers tied to the measured host. Require CI to regenerate both variants and check the raw evidence and rendered labels.

## 9. Limitations

The sample count is small. The runner can be shared and scheduler noise can change absolute timings. A different configuration can change startup work substantially. This comparison covers the selected Linux build and the synthetic profile. It makes no claims about loading a particular existing library.

## Historical measurements

The next section preserves the earlier process study and the machine on which it ran. Its quoted results apply only to that study.

## 10. The A15 process-level harness (lane F): what a shipped binary costs on this host

§§1–9 describe the RELEASE artifact: one paired CI run on `ubuntu-latest`, recorded in
`tests/perf/q22-baseline.json`, which the README and figures are recomputed from. They do not answer the A15
engineering question — what alpha.14 versus the current tree costs **as a running process** on the development
host, including peak RSS, CPU user+system, GC activity, tail latency under concurrency, soak drift, the 229-call
page load and the large-data trees — because the q22 script supports Linux only and was written for one pair of
cold starts, not for that matrix.

Lane F therefore added a THIRD layer rather than changing the release one:

| layer | subject | tool | artifact |
|---|---|---|---|
| in-process engineering | the Go handlers at 100/1,000/10,000 cards, chats, worlds, settings, 229 assets, provider assemble/marshal | `internal/server/bench_test.go` + `scripts/bench-profiles.mjs` | `tests/perf/bench-baseline.txt` (+ raw run) |
| release baseline | one shipped binary vs pinned Node, Linux CI, 3 alternating rounds | `scripts/smoke-metrics.mjs` + `tests/perf/q22-paired-benchmark.mjs` | `tests/perf/q22-baseline.json` |
| **A15 process-level (this section)** | **two shipped binaries (alpha.14 vs current) or GoTavern vs pinned Node, Windows arm64 development host** | **`scripts/a15-bench-suite.mjs`** | **`tests/perf/out/a15/*.json`** (gitignored; a recorded run is nominated per report) |

### 10.1 What it measures

| mode | measurement |
|---|---|
| `smoke` | per round, cold boot over a fresh tree and warm restart over the same tree: spawn→`GET /version` ms, steady RSS after warmup, peak RSS, CPU user+system over the request window, GC count/pause (gctrace), P50/P95 for `/version`, `/`, and one representative data route (settings aggregation by default) |
| `scale` | boot each generated tree and record the same facts: 100/1,000/10,000 cards, 10×2 MB chats, one 2,000-message JSONL chat, 1,000 world books, 1,100 settings documents, a complex preset tree, and a mixed tree |
| `concurrency` | fixed-duration in-flight 32 and 128 runs on a data route: throughput, P50/P95/P99/max, error count, CPU delta |
| `assets` | the 229 startup calls enumerated by `docs/frontend-startup-calls.md` (same manifest and method set as the in-process benchmark), total decoded bytes, non-2xx rows, latency distribution |
| `soak` | 10-minute sustained data-route load with 15 s process sampling: RSS drift, peak RSS, CPU, GC count |
| `paired` | alternating rounds of two subjects over identical freshly generated trees; reports both medians and their ratio, never asserts "faster" |

Process facts come from `tests/perf/procstat` (a Go helper): Windows `psapi!GetProcessMemoryInfo`
(`WorkingSetSize`, `PeakWorkingSetSize`) + `kernel32!GetProcessTimes` (`UserTime`, `KernelTime`) opened with
`PROCESS_QUERY_LIMITED_INFORMATION`; Linux `/proc/<pid>/status` (`VmRSS`, `VmHWM`) + `/proc/<pid>/stat`
(`utime`,`stime`, `USER_HZ=100`). Child time is excluded on both platforms. The method string is written into
every sample so the number can be traced to the API that produced it.

Trees come from `tests/perf/fixturegen`, whose shapes mirror the in-process generators (real decodable PNG cards
with a `chara` tEXt document and a same-size ancillary payload, padded JSON presets/worlds, LF and CRLF chats, one
very long line), so an in-process number and a process-level number describe the same tree.

### 10.2 Provenance in every artifact

`environment` carries git commit/branch/dirty, Go version, Node version, OS/arch/release, CPU model and logical
core count, total RAM, GOMAXPROCS, build flags, the `--load-label` (a shared host is never silently a quiet host),
run mode, rounds, requests per path, in-flight set, data scale and the artifact's own path; `subjects` carries
each binary's path, sha256, size, version identity and whether it is a PUBLISHED release artifact or a locally
rebuilt one. The alpha.14 subject is the published archive binary (sha256 verified against `checksums.txt`), never
a local rebuild of the tag, and a locally rebuilt current-SHA binary is always labelled as such.

### 10.3 Honest limits of this layer (also repeated into every artifact)

- Absolute milliseconds on the development host are comparable only **within** a run; seven lanes shared it during
  Phase 1. A run is published only when `--load-label` says the host was quiet, and the artifact keeps every raw
  sample and the min/max spread so a reader sees the noise.
- Windows cannot deliver SIGTERM to a console process; the artifact records `stop.mode = abrupt-windows`.
- Go allocation totals are not observable from outside a process: gctrace gives GC count/pause/heap goal, and
  B/op remains the in-process benchmark's number.
- The host is arm64. The published `windows-amd64` archive is the Lead-nominated alpha.14 subject for the primary
  pairing, which is fair only if the current subject is also built `GOARCH=amd64` (both then run under Windows
  x64 emulation); the native `windows-arm64` pairing is recorded separately and never mixed into one claim.
- One representative data route per run; the mode does not drive browser legs (a browser leg inside the timed
  window would measure the browser).

### 10.4 The quiet-window run (2026-11-05) and what it measured

Run with no other lane active (`--load-label "quiet: no other lane running"`), HEAD `a877d11` (a docs-only
descendant of the code-complete `f1396ce`; the subject binaries are LOCAL builds of `f1396ce`, arm64 sha256
`37a619d0...`, amd64 `db9fb36b...`, and the alpha.14 subjects are the PUBLISHED arm64/amd64 archives, sha256
verified against `checksums.txt`). The artifacts are local (`tests/perf/out/a15/*.json` and
`../a15-work/out/*.json`, gitignored) because this layer is Layer A by design: the RELEASE performance record is
the CI run named in `tests/perf/q22-baseline.json`, and no number below replaces it.

**The optimization's measured effect (P1 on/off arms, `scripts/a15-bench-p1-arms.mjs`, two test binaries
differing only in `readCharacterDataStrict`, 3 alternating rounds):**

| row | cold first request (1x, empty cache) | repeat path (10x) | repeat B/op |
|---|---|---|---|
| 10,000 cards / 4 KB image | 5,392 -> 6,531 ms (**+21.1%**) | 4,961 -> 4,096 ms (**-17.4%**), every cached round below every uncached round | 1,216 -> 968 MB (**-20.4%**) |
| 100 cards / 640 KB image | 166 -> 128 ms (-22.9%) | 170 -> 98 ms (**-42.3%**) | 182 -> 52 MB (**-71.3%**) |

Derived repeat-only ns (subtracting the still-cold first iteration): 10k 4,913 -> 3,826 ms (**-22.1%**), 640 KB
row -44.4%. **The claim this supports is narrow and stated as such: the cache wins on REPEAT reads and on
allocations, and it LOSES ~21% on the cold first request at 10k cards** because it performs an extra `os.Stat`
and path resolution per card. Both halves are measured, not inferred; the cold cost was accepted for this
release because a long-running server repeats far more than it cold-reads, and the release notes repeat it.

**Published alpha.14 vs the current tree (native arm64, 3 alternating rounds, 20 requests/path):**

| metric | alpha.14 | current | note |
|---|---|---|---|
| boot median (P95) | 239.2 ms (447.3) | **197.4 ms (198.2)** | 17.4% faster median and a far tighter tail |
| steady RSS | 23.74 MB | 24.75 MB | +4.3% |
| peak RSS | 24.54 MB | 25.29 MB | +3.1% |
| CPU user/system (20-request window) | 109 / 63 ms | 125 / 62 ms | |
| GC cycles | 2 | 3 | |
| complex-preset tree boot | 254.8 ms (P95 587.6) | 293.5 ms (P95 415.3) | median slower, tail better, RSS 2.9% lower |

**GoTavern vs pinned Node (Layer-A, host-specific):** boot 301.8 ms vs 42,600.3 ms (141x), steady RSS 24.1 vs
222.1 MB (9.2x lighter), peak RSS 24.4 vs 1,025.9 MB (42x lighter), `/version` median 23.9 vs 1,211.9 ms,
settings aggregation P95 55.7 vs 24.5 ms (**Node is faster on that one route; reported, not omitted**), CPU
47/32 vs 453/266 ms, GC 2 vs 127.

**Soak (10 min per subject, `/api/characters/all` over 1,000 cards):** alpha.14 RSS 87.99 -> 94.76 MB
(+6.77 MB), current 88.66 -> 95.77 MB (+7.11 MB); latency median 666 -> 511 ms, P95 757 -> 804 ms; CPU
241.9/235.9 s -> 205.7/160.9 s; GC 15,090 cycles / 59.9 s pause -> 7,152 / 41.1 s. The cache's allocation
reduction shows up as roughly half the GC work at the same drift.

**Concurrency (32/128 in-flight, 5 s, small-response route):** 643.5 req/s (P95 93.3 ms) @32 and 686.4
(P95 325.9) @128 for alpha.14; 596.1 (103.8) @32 and 693.1 (295.0, P99 1,427 vs 566) @128 for current. Equal
within noise at 128; current is worse on P95@32 and P99@128, so **no headline concurrency claim is made**.
(`/api/characters/all` at 32 in-flight saturates this 2-core host at ~2.2 req/s; recorded, not used as a tail
comparison.)

**Honest limits of these numbers:** a 2-logical-core development host; medians of 3 rounds with the raw
per-round values in the artifacts; `GOMAXPROCS` unset (Go default = 2); pinned Node's GC counters are
count-only; 1 GiB-memory-limit, file-descriptor and goroutine counts remain unmeasured, and they are listed as
unmeasured rather than reported as zero. Nothing here is spliced into the CI record in §1-§9.