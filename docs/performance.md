# Performance and resource evidence

**Status: VERIFIED for the Linux amd64 Beta 2 package.** [Run details](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941) · [Raw data](../tests/perf/q22-baseline.json) · [Chart provenance](assets/benchmark.svg.provenance.md) · [How to reproduce](perf-baseline.md)

## 1. The recorded paired baseline

In [run `51182500941`](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941), the same Linux runner started SillyTavern 1.19.1 and the GoTavern build at `75506bc`. The [release verification](https://github.com/cocokoishi/GoTavern/actions/runs/51217868511) matched the timed executable to the file inside the distributed archive.

| Identity | Observed value |
|---|---|
| GoTavern commit | `75506bc7cf3cfee6e8c72f1be5e5e68ca89336ee` |
| SillyTavern commit | `82b64a45c34facbc98ff4b9f33c067d3ccab6a17` |
| Linux executable SHA-256 | `31e265fb49a1f1c069e267ae1e38e25ca7ea127057591563b662605985b3bbb8` |
| Linux archive SHA-256 | `de32a1447f9f75eb52fb4d6f17eba0a840521f398ecbfcfc6ca8955159411e84` |
| Software | Node v24.24.0, Go 1.27.3, Linux 7.0.0-1021-aws |
| Runner | `ubuntu26`, 4 vCPU, 16,463,368,192 B RAM |

The [measurement code](../tests/perf/q22-paired-benchmark.mjs) creates a new data root for each start and writes the same minimal `config.yaml`. That file requests local listening, no content check, no accounts, no auto-connect, no browser launch and no extensions or model downloads. Node led the first and third rounds. GoTavern led the second. Each server completed **3 alternating rounds × 30 sequential requests per path**.

## 2. The four headline metrics

| Metric | SillyTavern 1.19.1 (Node) | GoTavern Beta 2 | How it was measured |
|---|---:|---:|---|
| Cold start to first `/version` 200 | 9,886 ms | **30 ms** | median of 3 alternating rounds with fresh data and the same config |
| Resident memory (`VmRSS` from `/proc`) | 1,268 MB | **22.9 MB** | median of 6 samples at readiness and after 30 requests per path (60 per round) |
| `GET /version` latency | 27.04 ms | **0.311 ms** | median of 90 sequential requests (p95: 28.66 / 0.642) |
| `GET /` latency (HTML shell) | 9.87 ms | **3.25 ms** | median of 90 sequential requests including gzip CPU |

All latency values use milliseconds. Memory uses decimal MB (1 MB = 1,000,000 bytes).
The [dark](assets/benchmark.svg) and [light](assets/benchmark-light.svg) charts use the unrounded Node and Go measurements. The ratios are 329.5x for startup, 55.37x for RSS, 86.98x for `/version` and 3.03x for `/`. Lower values mean less time or less resident memory.

Readiness includes the first valid version body. For each timed request, the [client](../tests/perf/q22-evidence.mjs) reads the entire body before stopping the timer. It rejects redirects, errors, incorrect media types, a different version identity or a different `index.html` digest. It checks identity after timing. The HTML measurement includes gzip CPU when the server compresses the response.

## 3. What the results cover

Each server also ran for ten minutes on a new data root. The driver sent 20 requests to `/version` per sample, every 30 seconds. The first sample followed the first 20 responses. The final sample came about 9½ minutes into the window. Each change is the last value minus the first, calculated before rounding. Memory use during startup can differ substantially from later samples.

| Server | Observed duration | Samples | First RSS | Last RSS | RSS change | p95 change |
|---|---:|---:|---:|---:|---:|---:|
| SillyTavern | 600.027 s | 20 | 1202.5 MB | 334.8 MB | -867.8 MB | -1.15 ms |
| GoTavern | 600.027 s | 20 | 21.7 MB | 22.1 MB | +0.4 MB | +0.52 ms |

The sample size is small. Startup includes scheduler noise and caches can stay warm between processes. A short series can show changes in resident memory but cannot establish their cause or rule out slower leaks. The version route does no model inference. The HTML route stops at the document and excludes script execution and rendering.

[Repeated requests and cards](beta2/performance.md) measure different work, including a 229-request path list, compression and cache costs. See the [same-commit report](beta2/same-sha-evidence.md) for the independent eight-account workload and restart checks.

## 4. Historical comparison on SillyTavern 1.19.0

The following rows compare two earlier Go builds. Their runners and startup profiles differ from the Beta 2 pair. The [earlier baseline](../tests/perf/q22-baseline-1.19.0.json) retains the raw samples and its own configuration.

| Metric | Previous record (run `41777492725`, commit `4fd8ed7`) | Later record (run `42012475880`, commit `f1396ce`) | Delta |
|---|---|---|---|
| Cold start to first `/version` 200 | 163 ms | **165 ms** | +1.2% |
| Resident memory | 39.8 MB | **40.5 MB** | +1.8% |
| `GET /version` median | 0.403 ms | **0.429 ms** | +6.5% |
| `GET /` median | 8.28 ms | **8.59 ms** | +3.7% |

These older observations range from +1.2% to +6.5%. They do not isolate the effect of a single code change.

## 5. Historical card-cache tradeoff

The older card benchmark measured how often the server had to re-read character metadata. The cold first request paid an extra file check per card.

| row | cold first request | repeat path | repeat allocations |
|---|---|---|---|
| 10,000 cards | 5.39 → 6.53 s (**+21%**, the cache adds a stat per card) | 4.96 → 4.10 s (**−17.4%**) | 1,216 → 968 MB (**−20.4%**) |
| 100 cards / 640 KB text | 166 → 128 ms | 170 → 98 ms (**−42.3%**) | 182 → 52 MB (**−71.3%**) |

**These are local, single-machine numbers** from a different workload. On 10,000 cards the cold request cost rose by 21% while repeats used less time and memory. Later [card-scale experiments](alpha18/perf/README.md) and [Beta 2 measurements](beta2/performance.md) record their own machines and workloads.

## 6. Resource coverage

| Question | Measurement | Limits |
|---|---|---|
| How quickly did a process accept a local request? | Three cold process starts per server | The operating system can cache files |
| How much memory was resident? | Six `VmRSS` readings per server | No peak memory or GC pause measurement in this comparison |
| How long did the two requests take? | Two medians and the version-route p95 | No concurrency or throughput estimate |
| Was the application usable after sustained writes? | Separate eight-account run and restart | The public test uses synthetic data |

## 7. Reproduce the measurement

Follow [the baseline procedure](perf-baseline.md) for release measurements. Compare the HTTP report, measured executable and release archive before interpreting the figure. A standalone source build cannot identify the binary a user received.

To regenerate the charts from the verified record in a development environment, run these commands in CI.

```sh
node tools/benchmark-svg.mjs --report tests/perf/q22-baseline.json \
  --out docs/assets/benchmark.svg --out-light docs/assets/benchmark-light.svg
node tools/check-perf-docs.mjs
node --test tests/docs/*.test.mjs
```

## 8. UNPROVEN and REPORT-ONLY rows

| Scope | Status and boundary |
|---|---|
| [GOAL.md](../GOAL.md) §14 | **NOT MET**. The long-lived private corpus was unavailable. Public captures use synthetic content. |
| Eight-user latency | **REPORT-ONLY**. The release checks sustained work and data integrity. Runner variation prevents a portable p95 budget. |
| Slow leaks | **UNPROVEN**. Each bounded observation has a detection floor. |
| Cold filesystem | The cold-guard runs in process. See [docs/alpha18/perf/](alpha18/perf/README.md) for the historical evidence. A cold disk latency budget remains unproven. |
| macOS ARM64 and windows/arm64 | Earlier runtime labels were UNVERIFIED and BUILD-ONLY respectively. Beta 2 ran both release archives natively. These Linux timings cannot be extrapolated to either platform. |
| Kernel storage failures | Real full-disk ENOSPC remains unproven. Injected errors exercise application handling. |
| Generation, streaming, cancellation | The paired test sends no provider requests. First-token, inter-frame, cancellation and concurrent p99 latency remain unproven. |
| Extensions | Browser checks cover selected behavior. The paired startup profile disables extensions. |

## 9. The evidence gate

The [recorder](../tools/record-perf-baseline.mjs) checks the actual round order, configuration, build, host and raw samples, including elapsed time for both windows. The [documentation check](../tools/check-perf-docs.mjs) compares table cells, citations, alternative text, units and chart bytes with that record. The [render check](../scripts/check-paired-docs.sh) measures both themes at three browser widths.
