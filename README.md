# GoTavern

**GoTavern replaces the SillyTavern server, not your chats or browser UI.** The prebuilt Go executable uses the original `config.yaml` and `data/` without Node.js. Keep the Node installation to switch back.

## Install

### 1. Drop it into the SillyTavern you already run (fastest)

Stop Node and back up config, data (including external roots), and any custom tokenizers. Extract the matching [release archive](https://github.com/cocokoishi/GoTavern/releases) separately and copy **both** the executable and tokenizers. Keep the Node launcher and dependencies.

[Check the upstream pin](docs/INSTALLATION.md#verify-the-upstream-pin) before using your live data.

```sh
# Linux amd64 example; use the matching archive on macOS or ARM64.
(
  set -eu
  st="/path/to/SillyTavern"
  test -d "$st"
  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  tar -xzf gotavern-linux-amd64.tar.gz -C "$stage"
  cp "$stage/gotavern" "$st/"
  mkdir -p "$st/src/tokenizers"
  cp -r "$stage/src/tokenizers/." "$st/src/tokenizers/"
  cd "$st"
  ./gotavern assets verify
  ./gotavern
)
```

```powershell
# Windows amd64 example; use gotavern-windows-arm64.zip on Windows ARM64.
$st = 'C:\path\to\SillyTavern'
if (-not (Test-Path -LiteralPath $st -PathType Container)) { throw "SillyTavern folder does not exist: $st" }
$stage = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
Expand-Archive -LiteralPath 'gotavern-windows-amd64.zip' -DestinationPath $stage -ErrorAction Stop
Copy-Item -LiteralPath "$stage\gotavern.exe" -Destination $st -ErrorAction Stop
New-Item -ItemType Directory -Path "$st\src\tokenizers" -Force -ErrorAction Stop | Out-Null
Copy-Item "$stage\src\tokenizers\*" "$st\src\tokenizers" -Recurse -Force -ErrorAction Stop
Set-Location -LiteralPath $st -ErrorAction Stop
.\gotavern.exe assets verify
if ($LASTEXITCODE -eq 0) { .\gotavern.exe }
```

Keep `server.js`. GoTavern prefers your `public/` files but serves its embedded `/lib.js`. Verify that it reports the installed tokenizer directory. Custom UI patches may differ; [Node server plugins are unsupported](docs/extension-route-coverage.md).

**Service managers:** in standalone mode, without path flags, GoTavern looks for `config.yaml` and resolves relative data paths next to the executable, even if the working directory is elsewhere. If you override either path, pass both as absolute paths so the service does not pick up a different config or data directory:

```sh
/path/to/SillyTavern/gotavern --configPath /path/to/SillyTavern/config.yaml --dataRoot /path/to/SillyTavern/data --browserLaunchEnabled false
```

Global mode ignores the path flags. First boot may add files; try a copy first. Never run both servers against the same writable data. Keep the same browser profile and URL to retain browser-only preferences.

**Back to Node:** stop GoTavern and back up the current config and data, including any external data root. Start the matching SillyTavern installation with its original launcher and the same config and data paths. Leave the data in place: open a chat you edited under GoTavern and check that its latest message is there. Restore the pre-switch backup only if you intend to undo later changes, while both servers are stopped. See the [rollback checklist](docs/INSTALLATION.md#9-rollback-to-sillytavern), [Beta 1 Windows stock-tree verification](docs/beta1/install-verification.md) and the 1.19.1 preview results: [Linux round-trip](docs/node-stock-tree.md) and [native Windows ARM64 settings handback](docs/compatibility-matrix-1.19.1.md#preview-results-stock-folder-and-saved-worldbook).

### 2. Installer script into a fresh folder

```sh
mkdir GoTavern && cd GoTavern
curl -fsSL https://raw.githubusercontent.com/cocokoishi/GoTavern/main/install.sh | sh -s -- --version v0.1.0-beta.1
./start.sh
```

```powershell
mkdir GoTavern; cd GoTavern
irm https://raw.githubusercontent.com/cocokoishi/GoTavern/main/install.ps1 -OutFile install.ps1
.\install.ps1 -Version v0.1.0-beta.1
.\Start.cmd
```

Both installers verify `checksums.txt`. Omit the version flag for the [latest stable release](https://github.com/cocokoishi/GoTavern/releases/latest).

### 3. Docker

```sh
docker pull ghcr.io/cocokoishi/gotavern:v0.1.0-beta.1
```

`:latest` stays on the newest stable release; a prerelease publishes only its own tag.

### 4. Existing data, explicit copy

`gotavern migrate` copies a SillyTavern installation without writing to the source. Symlinks are refused rather than followed, and a destination holding runtime state is refused unless `--force` backs it up first. Platform matrix, update, rollback and preflight refusals: [`docs/INSTALLATION.md`](docs/INSTALLATION.md).

> The tests use synthetic data. The [`GOAL.md` §14](GOAL.md) requirement for a real, long-used user directory is **not met**. Back up before switching.

## Compatibility

GoTavern writes SillyTavern files directly, with no private database. Differential tests compare browser behavior, HTTP, provider traffic, disk state, and lifecycle against original Node. See [1.19.1 evidence by measured commit](docs/compatibility-matrix-1.19.1.md).

## Release status

Install examples use the published [`v0.1.0-beta.1` prerelease](docs/release-notes-v0.1.0-beta.1.md), pinned to SillyTavern 1.19.0. Source builds on this validation branch pin original [SillyTavern 1.19.1](upstream/SILLYTAVERN_VERSION) (`82b64a45c`). CI compares assets and runtime identity with stock. [Node observations](tests/oracle/1.19.1/) and [Linux rollback tests](docs/node-stock-tree.md) are scoped; past measurements do not become 1.19.1 results. **This is a runtime preview, not the Beta 2 release.**

[![GoTavern CI](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml/badge.svg)](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/cocokoishi/GoTavern?label=release)](https://github.com/cocokoishi/GoTavern/releases)

## Performance

These benchmarks use the 1.19.0 baseline, not Beta 2.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="Paired benchmark, one shared runner, both servers from the same checkout: GoTavern cold-starts in 165 ms against Node's 14,515 ms (87.97x faster), holds 40.5 MB RSS against 915 MB (22.60x lighter), answers GET /version in 0.429 ms against 65.55 ms (152.9x faster) and GET / in 8.59 ms against 13.78 ms (1.60x faster). Each row has its own zero-based axis whose maximum is printed; method and caveats are in the Performance section." width="1200">
</picture>

| Metric | Pinned Node SillyTavern | GoTavern | How it was measured |
|---|---|---|---|
| Cold start to first `/version` 200 | 14,515 ms | **165 ms** | median of 3 alternating rounds; fresh data root each round, no `config.yaml` |
| Steady-state RSS (`VmRSS` from `/proc`) | 915 MB | **40.5 MB** | median of 6 samples after readiness and 30 requests per path (60 per round) |
| `GET /version` latency | 65.55 ms | **0.429 ms** | median of 90 sequential requests (p95: 70.33 / 0.596) |
| `GET /` latency (HTML shell) | 13.78 ms | **8.59 ms** | median of 90 sequential requests; GoTavern's number includes gzip CPU |

Memory is decimal MB (1 MB = 1,000,000 bytes); every other number is milliseconds. [The committed benchmark](tests/perf/q22-baseline.json) drives this table and both figures; CI recomputes the values. The record is `GoTavern smoke metrics` run `42012475880` (success) at commit `f1396ce`: one shared runner, both servers booted from the same pinned checkout. These are server measurements, not minimum RAM requirements: they exclude the browser and any local inference service. Budget separately for those and for your own data and concurrent clients.

- **Regressions are shown, not hidden.** `/` carries gzip CPU because the HTML shell is compressed, and this release does not claim an improvement in these four headline metrics: every delta from the previous record is 1-6%, inside this harness's run-to-run variation.
- A ten-minute soak per subject recorded GoTavern RSS drift `-0.1 MB` and p95 `+0.35 ms` (pinned: `-571.3 MB` RSS, `-3.29 ms` p95). Method, the shipped optimization's on/off arms with the cost beside the gain, and every UNPROVEN row are in [`docs/performance.md`](docs/performance.md).

## Evidence

Historical regression counts, not 1.19.1 coverage: <!-- BEGIN GENERATED: provider-wire.summary -->`25` sources with recorded provider-wire captures; `262` recorded scenarios.<!-- END GENERATED: provider-wire.summary --> · <!-- BEGIN GENERATED: browser.sources -->`15`<!-- END GENERATED: browser.sources --> source pairs with generation and streaming browser comparisons · <!-- BEGIN GENERATED: startup.requests -->`353`<!-- END GENERATED: startup.requests --> startup requests compared at boot. Per-route ledgers: [`docs/compat-matrix.md`](docs/compat-matrix.md), [`docs/surface-coverage.md`](docs/surface-coverage.md), [`docs/goal-scorecard.md`](docs/goal-scorecard.md).

## Documentation

- [`docs/INSTALLATION.md`](docs/INSTALLATION.md): install, update, rollback, migration, platform matrix and acceptance evidence.
- [`docs/performance.md`](docs/performance.md): the paired benchmark, the recorded method and every unproven row.
- [`docs/SEMANTIC-COMPATIBILITY.md`](docs/SEMANTIC-COMPATIBILITY.md): the five observer surfaces and the pass standard.
- [`docs/goal-scorecard.md`](docs/goal-scorecard.md): 22 user questions, each with a state and an artefact.
- [`docs/development-loop.md`](docs/development-loop.md): test tiers, and what only the oracle can decide.

## License

**AGPL-3.0**, consistent with the SillyTavern frontend it serves. The root [`LICENSE`](LICENSE) is copied from the pinned SillyTavern source, and every release archive ships `THIRD_PARTY_NOTICES.txt`.
