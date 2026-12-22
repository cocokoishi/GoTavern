# Serving the embedded frontend in Beta 2

A repeat visit can ask the server to compress hundreds of files again. GoTavern now remembers a
compressed copy only after a client asks for that encoding of an embedded script, stylesheet or
HTML document. A file from disk takes precedence on each request. A disk edit of the same size
must be visible immediately. Tokens, user files, dynamic API responses and byte ranges stay
outside this cache.

## What changed on the same runner

[Run 51003432737](https://github.com/cocokoishi/GoTavern/actions/runs/51003432737) at `39bd7589`
compared the same Go handler with and without its cached encodings. Each row shows the median
of four benchmark results per arm. The control streams through the same encoders. The recorded
[229 request methods and paths](../frontend-startup-calls.md) are replayed sequentially with
`httptest` and a synthetic installation. The two arms return the same total response body bytes.

| Accept-Encoding | Streaming | Reuse | Time change | Allocated bytes per workload, streaming → reuse | Response body bytes |
|---|---:|---:|---:|---:|---:|
| `gzip, deflate, br` | 179.70 ms | 6.93 ms | −96.14% | 22,044,398 → 8,282,982 | 2,802,038 |
| `gzip, deflate` | 95.08 ms | 7.12 ms | −92.51% | 16,389,344 → 8,908,903 | 2,855,401 |
| No compression | 17.10 ms | 17.37 ms | +1.60% | 24,909,696 → 24,910,457 | 8,304,250 |

The uncompressed control moved slightly in both directions across runs. We do not claim an
improvement there. The measurements include request construction and the response recorder.
They exclude browsers, network latency and model inference. They describe warm, repeated work
in a Go test binary. A release archive has separate process-level measurements.

## First visit and memory

The first qualifying GET pays the cost of compressing the complete file before its first body byte.
GoTavern shares that work among concurrent requests. The manifest limits the keys a client can
populate. Requesting every one of the **299** eligible assets retains 3,577,012 gzip payload bytes
and 3,356,271 Brotli payload bytes if clients ask for both. The combined 6,933,283 bytes exclude
map entries, allocator rounding, encoder buffers and process overhead. This is a payload count.
Measure process RSS separately. A new executable starts with empty slots.

## How to check the result

Dispatch [bench profiles](../../.github/workflows/bench-profiles.yml) with
`check_embedded_gzip=true`. The [script](../../scripts/measure-embedded-gzip.sh) uses a detached
worktree of the same revision. It clears only the embedded lookup in the control test binary.
Both arms use Go 1.27.3 on Linux amd64, `GOMAXPROCS=4`, the default one-second benchmark target,
and the runner's default `CGO_ENABLED=1`. The native release builds use `CGO_ENABLED=0`.

The table comes from [all 32 rows](embedded-gzip-51003432737.tsv). The sequence is control,
reuse, reuse, control, reuse, control, control, reuse. For each benchmark and arm, sort each
metric independently and average the middle two values. Compute time change from unrounded
nanoseconds. The script-only benchmark has no body-byte metric and leaves that column empty.
The TSV files retain every measured row, iteration count and arm. Console warnings about
the scratch installation's missing tokenizer tree are omitted. No tokenizer call is timed.

| Revision | Runner CPU | Design | Per-round data | Actions run |
|---|---|---|---|---|
| `4fd395bc` | AMD EPYC 9V74 | Four gzip files | [24 rows](embedded-gzip-50999538984.tsv) | [50999538984](https://github.com/cocokoishi/GoTavern/actions/runs/50999538984) |
| `b19f3bed` | AMD EPYC 7763 | Manifest-bounded gzip | [24 rows](embedded-gzip-51000981247.tsv) | [51000981247](https://github.com/cocokoishi/GoTavern/actions/runs/51000981247) |
| `39bd7589` | AMD EPYC 7763 | Independent gzip and Brotli slots | [32 rows](embedded-gzip-51003432737.tsv) | [51003432737](https://github.com/cocokoishi/GoTavern/actions/runs/51003432737) |

Compare arms within one run. The guest CPU and runner load can differ between jobs.
The three jobs used image `ubuntu26` build `20261214.36.1` and kernel `7.0.0-1024-azure`.

## Compatibility checks

The [captured negotiation cases](../../tests/oracle/1.19.1/compression-brotli.json) use the
Express middleware from the pinned stock dependency lock. They include 1023, 1024 and 1025
byte bodies. The [native Go checks](../../internal/server/static_compression_test.go) decode
every eligible file and exercise simultaneous requests, disk replacements, conditional GETs,
HEAD and byte ranges. The [Docker check](../../scripts/qualify-docker-compose.sh) uses Node's
independent Brotli decoder on the real HTTP response and compares the entire script with the
upstream file.

In run 51003432737, substituting the stylesheet for the script failed both representation tests.
Preferring gzip over Brotli failed `TestStockCompressionQualityAtThreshold/1.19.1/1024/br,_gzip`.
Both changes were removed in the isolated worktree. The uncached `go test -count=1` recheck passed.

## In-process regression baseline

The [raw benchmark output](../../tests/perf/bench-baseline-raw.txt) and
[reference medians](../../tests/perf/bench-baseline.txt) come from the five-round benchmark
job in run 51003432737. Its 190 observations cover all 32 previous benchmarks and six additions.
The preceding record at `5aef3db5` predates the single-buffer ordered JSON writer,
the character card text change, the removal of repeated chat-history scans and the embedded
response cache. The additions cover four ordered JSON cases, a public validator lookup and
a browser offer that includes Brotli. The job keeps its existing two-sided comparison limits.
These measurements use their own runs and durations. The table above compares two arms
within a separate experiment in the same job.
