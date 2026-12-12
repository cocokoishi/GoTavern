# GoTavern

**GoTavern replaces the SillyTavern server, not your chats or browser UI.** The Go binary reads and writes your original `config.yaml` and `data/`. Node.js is not needed to run GoTavern; keep it for rollback.

[Historical 1.19.0 benchmark](#performance): 165 ms to first `/version` response with Go vs 14,515 ms with Node on one Linux runner. These are not Beta 2 timings.

## Install

### 1. Drop it into the SillyTavern you already run (fastest)

Stop Node. Back up config, data (including external roots) and custom tokenizers. [Verify the checksum](docs/INSTALLATION.md#verify-a-manual-download) of your [release archive](https://github.com/cocokoishi/GoTavern/releases). Extract separately; copy **both** the executable and tokenizers. Keep the Node launcher and dependencies.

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

Keep `server.js`. GoTavern uses local `public/` and embedded `/lib.js`; custom UI patches may differ.

**Service managers:** in standalone mode, defaults resolve beside the executable, not the working directory. If you override either path, pass both as absolute paths:

```sh
/path/to/SillyTavern/gotavern --configPath /path/to/SillyTavern/config.yaml --dataRoot /path/to/SillyTavern/data --browserLaunchEnabled false
```

Global mode ignores these flags. Try a copy first: boot can add files. Never run both servers on one writable tree. Retain your browser profile and URL for browser-only preferences.

**Back to Node:** stop GoTavern, back up the current config and all data roots, then start the matching Node version with its original launcher and paths. Reopen a chat saved in GoTavern. Only restore an older backup to undo newer changes, with both servers stopped. [Rollback checklist](docs/INSTALLATION.md#9-rollback-to-sillytavern).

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

`:latest` follows stable releases, not prereleases.

### 4. Existing data, explicit copy

`gotavern migrate` copies without writing to the source. Symlinks are refused. A destination with runtime state is refused unless `--force` backs it up first. [Migration and platform guide](docs/INSTALLATION.md).

> The stock-folder tests use synthetic data. The [`GOAL.md` §14](GOAL.md) bar is **not met**: no real, long-used private tree has passed the file census, browser/provider comparison, handback and failure-recovery checks together. Back up before switching.

## Compatibility

**Trying the bare binary?** [Check the 1.19.1 drop-in and rollback guide](docs/beta2-drop-in.md) first. A working Node tree can supply some tokenizer data, but it is not the full archive. **Convert AVIF to PNG or JPEG before upload:** a successful response can still leave you without a saved card.

No private database. The [1.19.1 matrix](docs/compatibility-matrix-1.19.1.md) names each tested build: original Node read settings saved by Go on Windows ARM64 (`cdcc65ed`); a separate Chromium worldbook test compared the final request to an offline provider (`c1cc29a2`). Neither is a whole-release verdict.

Browser extensions are in scope. The [20 locked revisions](tests/browser/third-party-extensions.lock.json) are a test set, not an ecosystem guarantee. Tavern Helper (JS-Slash-Runner) needs separate tests: its iframe bridge, saved variables, events and generation traffic matter, not just loading its files. LittleWhiteBox's standard file, worldbook, group and image APIs are in scope. GoTavern does **not** run Node server plugins: LittleWhiteBox's plugin-backed background jobs and Exa proxy require Node. See the [pinned scenarios](docs/extension-route-coverage.md).

## Release status

Install examples use the published [`v0.1.0-beta.1` prerelease](docs/release-notes-v0.1.0-beta.1.md) (SillyTavern 1.19.0). This branch targets stock [1.19.1](upstream/SILLYTAVERN_VERSION) at [`82b64a45c`](upstream/SILLYTAVERN_COMMIT). **Beta 2 is not published.** [Stock observations](tests/oracle/1.19.1/) · [Linux rollback previews](docs/node-stock-tree.md).

[![GoTavern CI](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml/badge.svg)](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/cocokoishi/GoTavern?label=release)](https://github.com/cocokoishi/GoTavern/releases)

## Performance

**Historical 1.19.0 benchmark, not Beta 2.** For 1.19.1 the [paired benchmark](tests/perf/q22-paired-benchmark.mjs) compares startup, process RSS and sequential HTTP latency against stock. No final-package speedup is claimed here.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="Paired benchmark, one shared runner, both servers from the same checkout: GoTavern cold-starts in 165 ms against Node's 14,515 ms (87.97x faster), holds 40.5 MB RSS against 915 MB (22.60x lighter), answers GET /version in 0.429 ms against 65.55 ms (152.9x faster) and GET / in 8.59 ms against 13.78 ms (1.60x faster). Axes start at zero; units and method are below." width="1200">
</picture>

| Metric | Pinned Node SillyTavern | GoTavern | How it was measured |
|---|---|---|---|
| Cold start to first `/version` 200 | 14,515 ms | **165 ms** | median of 3 alternating rounds; fresh data root each round, no `config.yaml` |
| Steady-state RSS (`VmRSS` from `/proc`) | 915 MB | **40.5 MB** | median of 6 samples across 3 rounds: one at readiness and one after 30 requests per path (60 per round) in each round; not peak RSS or minimum host RAM |
| `GET /version` latency | 65.55 ms | **0.429 ms** | median of 90 sequential requests (p95: 70.33 / 0.596) |
| `GET /` latency (HTML shell) | 13.78 ms | **8.59 ms** | median of 90 sequential requests; GoTavern's number includes gzip CPU |

Memory is decimal MB (1 MB = 1,000,000 bytes); times are milliseconds. [Raw record](tests/perf/q22-baseline.json): `GoTavern smoke metrics` run `42012475880` at `f1396ce`, both servers on one runner. These are server measurements, not minimum RAM, browser load time or model-generation speed.

- `/` includes gzip CPU. The historical comparison with the preceding build shows no improvement beyond run-to-run variation.
- Ten-minute drift: Go RSS `-0.1 MB`, p95 `+0.35 ms`; Node RSS `-571.3 MB`, p95 `-3.29 ms`. [Method and limits](docs/performance.md).

## Evidence

Historical regression counts, not 1.19.1 coverage: <!-- BEGIN GENERATED: provider-wire.summary -->`25` sources with recorded provider-wire captures; `262` recorded scenarios.<!-- END GENERATED: provider-wire.summary --> · <!-- BEGIN GENERATED: browser.sources -->`15`<!-- END GENERATED: browser.sources --> source pairs with generation and streaming browser comparisons · <!-- BEGIN GENERATED: startup.requests -->`353`<!-- END GENERATED: startup.requests --> startup requests compared at boot. Per-route ledgers: [`docs/compat-matrix.md`](docs/compat-matrix.md), [`docs/surface-coverage.md`](docs/surface-coverage.md), [`docs/goal-scorecard.md`](docs/goal-scorecard.md).

## Documentation

- [Installation](docs/INSTALLATION.md) · [Performance evidence](docs/performance.md)
- [Compatibility standard](docs/SEMANTIC-COMPATIBILITY.md) · [Evidence scorecard](docs/goal-scorecard.md)
- [Test tiers and the Node oracle](docs/development-loop.md)

## License

**AGPL-3.0**, consistent with the SillyTavern frontend it serves. The root [`LICENSE`](LICENSE) is copied from the pinned SillyTavern source, and every release archive ships `THIRD_PARTY_NOTICES.txt`.
