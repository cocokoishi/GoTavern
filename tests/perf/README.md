# `tests/perf` — the engineering performance gate

This directory holds the same-host benchmark baseline and the tooling notes for the M2 "performance baseline"
milestone. The paired product-level measurement against pinned Node lives in
`tests/perf/q22-paired-benchmark.mjs`; the in-process engineering measurement lives in
`internal/server/bench_test.go` and is driven by `scripts/bench-profiles.mjs`.

## What is measured

| benchmark | subject |
|---|---|
| `BenchmarkVersion`, `BenchmarkFrontendIndex`, `BenchmarkFrontendAsset`, `BenchmarkManyFrontendAssets` | the tiny/hot static HTTP surfaces that already existed |
| `BenchmarkSettingsGet` | the small-tree aggregation route (existing) |
| `BenchmarkCharactersAll` | the one-card character route (existing) |
| `BenchmarkCharactersAllScale/{cards_100_128KB_image,cards_1000_32KB_image,cards_10000_4KB_image,cards_100_640KB_image}` | `/api/characters/all` at 100/1000/10000 generated cards, plus the per-image-byte coefficient |
| `BenchmarkChatSummary/{chats_10_x_2MB,chats_100_x_256KB,chats_1000_x_16KB}` | `/api/characters/chats` — `getChatInfo` per JSONL file |
| `BenchmarkChatsRecent/{...}` | `/api/chats/recent` — enumerate + stat + sort + summarize |
| `BenchmarkSettingsGetScale/{files_per_dir_20,files_per_dir_100}` | settings aggregation over 220/1100 generated preset/theme/QR documents |
| `BenchmarkWorldInfoList/{worlds_50_x_128KB,worlds_200_x_32KB,worlds_1000_x_8KB}` | `/api/worldinfo/list` |
| `BenchmarkStaticPageLoad` | all 229 paths from `docs/frontend-startup-calls.md`, count asserted |
| `BenchmarkChatCompletionAssemble/{largest_recorded,scaled_1MB}` | decode browser body + pinned plan + marshal provider body |
| `BenchmarkChatCompletionMarshal/{largest_recorded,scaled_1MB}` | `marshalOrderedNodeJSON` over the produced provider body |

Every fixture is generated in `bench_test.go` from fixed constants (xorshift64\* for noise, no `math/rand`,
no private data), so the same bytes are produced on every host. The character-card PNGs are real PNGs with a
real `chara` tEXt card; the avatar payload is one valid ancillary chunk of deterministic pseudo-random bytes
of the same size, because the reader copies chunk bytes but never decodes them — the card-shape rationale is
in the section header of `internal/server/bench_test.go`.

## Baseline and regeneration

* Committed baseline (medians of `--rounds` rounds, plus host facts): `tests/perf/bench-baseline.txt`.
* The raw `go test -bench` output that produced it: `tests/perf/bench-baseline-raw.txt`.
* Artifacts from a run (raw output, pprof files, trace, comparison table, environment): `tests/perf/out/`,
  uploaded by `.github/workflows/bench-profiles.yml`. That directory is gitignored.

Regenerate ONLY when the observation legitimately changed (a benchmark's input or subject changed, or a real
product change landed and the new cost is the accepted cost):

```bash
node scripts/bench-profiles.mjs --update-baseline --out-dir tests/perf/out
```

Use a clean tree, on the same runner image as the comparison (`ubuntu-latest` for the committed baseline), and
commit the baseline together with its raw run. The script records the commit, Go version, GOOS/GOARCH,
GOMAXPROCS and runner image in the baseline header, and the workflow refuses to compare numbers from a
different host (exit 2) instead of splicing them.

## The comparison rules (why a green means something)

`node scripts/bench-profiles.mjs` builds the package test binary once, then:

1. runs the benchmark set for `--rounds` rounds with `-benchmem`, takes the median per metric, and compares
   with the committed baseline;
2. fails when a baseline metric is missing from the current output (the `b.ReportAllocs` teeth: a missing
   column is a failure, never a skipped comparison);
3. fails on a **two-sided** change beyond the tolerances — ns/op 60 %, B/op 15 %, allocs/op 15 %. A dramatic
   speedup fails too, because on identical input it means the benchmark stopped measuring the same work; the
   baseline then has to be regenerated deliberately;
4. fails when a benchmark appears in or disappears from the current run;
5. runs the same set with `-cpuprofile`, `-memprofile`, `-blockprofile` and `-mutexprofile`, projects the
   heap profiles into `alloc_space`/`alloc_objects` top tables, and runs a bounded subset with `-trace` (the
   trace is proven readable by projecting its scheduler profile through `go tool pprof`, because Go 1.27's
   trace CLI has no `-tool=dump`).

A local run on another OS/arch cannot compare against the CI baseline by accident; use `--ignore-host` only
for triage and say so in the report.

## How the gate proves itself (teeth)

The workflow runs `node scripts/bench-profiles.mjs --self-test` before it measures anything. The self-test
feeds the comparator synthetic baseline/current pairs and requires each failure class to be caught: a baseline
metric missing from current output, ns/op slower by more than the tolerance, ns/op dramatically FASTER (identical
input means different work), B/op outside the tolerance, a vanished benchmark, a new benchmark, and a different
host. A comparator that stops catching any of them makes the self-test -- and therefore the job -- red.

Two measured facts about what a live mutation can and cannot show, so nobody claims a tooth that does not exist:

* Removing `b.ReportAllocs` from a benchmark is **not observable while the harness passes `-test.benchmem`**:
  `go test` reports B/op and allocs/op unconditionally in that mode (verified on windows/arm64 go1.27.3 -- the
  mutated benchmark still printed `111711280 B/op 422990 allocs/op`). The MISSING-METRIC tooth therefore guards
  the case where it is observable (a harness that drops `-test.benchmem`), and the self-test exercises it.
* The live end-to-end tooth is a benchmark that stops measuring its real route (for example, sending the chat
  summary request to `/version`): the two-sided tolerances catch it as a SPEEDUP, not a pass.

The host-facts guard compares goos, goarch, Go version, GOMAXPROCS and the runner image label. The runner image
**version** is recorded in the baseline header for provenance but is not compared: GitHub rotates
`ubuntu-latest` about weekly (measured in this lane as `20261026.180.1` -> `20261101.186.1` between two runs six
minutes apart), so gating on it would go red for a reason unrelated to the product.

## The A15 process-level harness (lane F)

The two layers above measure handlers in-process and one paired release run on Linux CI. A third layer answers the
A15 question — what a SHIPPED binary costs as a running process on the Windows arm64 development host, and how
that compares with the published alpha.14 binary:

* `scripts/a15-bench-suite.mjs` — modes `smoke` (cold + warm boot rounds, steady/peak RSS, CPU user+system, GC
  counters, latency for `/version`, `/` and one data route), `scale` (100/1,000/10,000 cards, 10×2 MB chats, a
  2,000-message JSONL chat, 1,000 worlds, 1,100 settings documents, complex preset, mixed), `concurrency`
  (in-flight 32/128 tail latency and throughput), `assets` (the 229 startup calls from
  `docs/frontend-startup-calls.md`), `soak` (10-minute RSS drift) and `paired` (alternating rounds of two
  subjects over identical fresh trees). Every artifact carries commit/Go/OS/CPU/RAM/GOMAXPROCS/build flags/run
  mode/data scale/concurrency/rounds/load label/raw-artifact path, and each subject's sha256, size and whether it
  is a PUBLISHED release binary or a local rebuild.
* `tests/perf/procstat` — the process facts helper: Windows `psapi!GetProcessMemoryInfo` +
  `kernel32!GetProcessTimes`; Linux `/proc/<pid>/status` + `/proc/<pid>/stat`. The method string is recorded with
  every sample; child CPU time is excluded on both platforms.
* `tests/perf/fixturegen` — deterministic data roots whose shapes mirror `internal/server/bench_test.go`
  (real decodable PNG cards with a `chara` tEXt document, padded JSON presets/worlds, LF+CRLF chats with one very
  long line, a 2,000-message chat with a swipe branch).

Artifacts are written to the gitignored `tests/perf/out/a15/*.json`. The alpha.14 subject is the published
release archive with its sha256 verified against `checksums.txt`, never a local rebuild of the tag. The method,
the noise discipline (a run is published only with `--load-label` naming a quiet host) and the arm64/amd64
pairing rule are in `docs/perf-baseline.md` §10.
### Beta 2 mixed soak

`node tests/perf/beta2-recovery-soak.mjs BINARY COMMIT NEW_REPORT SECONDS [--qualification]`
runs the eight-session loopback workload against a locally built Linux binary. Put the
Go build toolchain on `PATH`, use a clean checkout of the specified commit, and pass
a new report filename. The harness checks embedded Go Git build metadata, exact
binary hashes before and after the workload, and the checkout. A short smoke can
pass but never sets `qualifiedSoak`. Use `--qualification` on the final candidate;
for example, request `300 --qualification`. The schema-5 `beta2-mixed-work-v2`
run completes both the requested continuous observation on both clocks and at
least 450 fully checked waves (ten 45-wave static/burst cycles). At the wave
floor this means 5,760 static checks, 31 process samples, 256 per-account
closure checks and 16,816 checked HTTP operations. If the requested time
expires first, the real workload continues through the wave floor; the measure
is not a 30-hour endurance claim. Existing schema-4 previews and separate runs
are not cumulative. Browser, cross-platform and formal release CI remain separate.

Validate the saved report separately with
`node tests/perf/verify-beta2-soak.mjs REPORT EXPECTED_COMMIT EXPECTED_BINARY_SHA256`.
Take both expected values from the independently verified candidate build, not
from the report itself. The verifier checks workload and disk counters, process
and time continuity, the final clean shutdown, and all eight stored accounts
after shutdown. It rejects diagnostic or partial reports. A consistent report
is not an attestation by itself and does not replace any same-SHA release gate.

### Graceful restart and eight-account data custody (Linux, short smoke)

Run `node tests/perf/restart-custody.mjs /absolute/path/to/gotavern /new/path/report.json`.
The harness starts the binary on loopback with disposable data, saves eight distinct users’ settings
and chats, then sends SIGTERM. It starts the same installed binary on the same data without rewriting
config or recreating accounts. Each existing user signs in again and reads their exact settings and
whole chat before any new writes. A second wave appends to each original chat; after the second
clean stop, the harness checks settings and chat files again. The report has four receipts per user
plus both process exits. Generated test data is removed; the new report is retained.

This checks graceful restart, not crash recovery or real-browser compatibility. Do not add its
runtime to a continuous qualification soak. The receipt verifier has independent negative controls:
`node --test tests/perf/restart-custody.test.mjs`.
