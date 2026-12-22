# GoTavern

[简体中文](README.zh-CN.md) · [Download Beta 2](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) · [Installation guide](docs/INSTALLATION.md) · [Compatibility](#compatibility)

Run **SillyTavern 1.19.1** with a single Go process. GoTavern serves the original web interface and reads your characters, chats, worlds and presets directly. Native packages include the tokenizer data. You need no Go, Node.js or npm installation.

## Install

**Beta 2 is a prerelease.** Select `v0.1.0-beta.2` explicitly. The [stable channel](https://github.com/cocokoishi/GoTavern/releases/latest) uses a different version. Choose a native archive from the [release assets](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) and [verify its checksum](docs/INSTALLATION.md#verify-a-manual-download).

| System | Intel / AMD 64-bit | ARM64 |
|---|---|---|
| Windows | `gotavern-windows-amd64.zip` | `gotavern-windows-arm64.zip` |
| macOS | `gotavern-darwin-amd64.tar.gz` | `gotavern-darwin-arm64.tar.gz` (Apple silicon) |
| Linux | `gotavern-linux-amd64.tar.gz` | `gotavern-linux-arm64.tar.gz` |

Already using SillyTavern? [Test the switch on a copy](#switch-an-existing-sillytavern-installation) before opening the original data.

### Try it in a new folder

Extract the archive into an empty folder and keep `src/tokenizers/` beside the executable. Run **Start.cmd** on Windows or `./start.sh` on Linux and macOS. Open [127.0.0.1:8000](http://127.0.0.1:8000/) with the default configuration. To install from a shell instead, run one of these in an empty directory.

```sh
curl -fsSLo install.sh https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.2/install.sh &&
sh install.sh --version v0.1.0-beta.2 && ./start.sh
```

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.2/install.ps1 -OutFile install.ps1 -ErrorAction Stop
.\install.ps1 -Version v0.1.0-beta.2
.\Start.cmd
```

### Switch an existing SillyTavern installation

1. **Stop Node and back up every data root**, including external paths, `config.yaml` and custom tokenizers. Try a separate copy first. Check that its paths point to the copy. Startup can modify files.
2. [Check the upstream version](docs/INSTALLATION.md#verify-the-upstream-pin). Unpack separately. Copy just the executable and `src/tokenizers/` into the stopped installation. Keep your original launcher, dependencies and `public/`.
3. From the download directory, set the target to your **test copy** and use the archive for your platform.

```sh
(
  set -eu
  st="/path/to/SillyTavern-copy"
  test -f "$st/server.js"
  stage=$(mktemp -d)
  trap 'rm -rf -- "$stage"' EXIT
  tar -xzf gotavern-linux-amd64.tar.gz -C "$stage"
  cp "$stage/gotavern" "$st/"
  mkdir -p "$st/src/tokenizers"
  cp -R "$stage/src/tokenizers/." "$st/src/tokenizers/"
  cd "$st"
  ./gotavern version --json
  ./gotavern assets verify
  ./gotavern
)
```

```powershell
$st = 'C:\path\to\SillyTavern-copy'
if (-not (Test-Path -LiteralPath "$st\server.js" -PathType Leaf)) { throw 'Check the installation path' }
$stage = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
Expand-Archive -LiteralPath gotavern-windows-amd64.zip -DestinationPath $stage -ErrorAction Stop
Copy-Item -LiteralPath "$stage\gotavern.exe" -Destination $st -ErrorAction Stop
New-Item -ItemType Directory -Path "$st\src\tokenizers" -Force -ErrorAction Stop | Out-Null
Copy-Item "$stage\src\tokenizers\*" "$st\src\tokenizers" -Recurse -Force -ErrorAction Stop
Set-Location -LiteralPath $st -ErrorAction Stop
.\gotavern.exe version --json
.\gotavern.exe assets verify
if ($LASTEXITCODE -eq 0) { .\gotavern.exe }
```

**Check the switch.** Use the same URL and browser profile. Open two chats, save a message to one, restart, then check both. Never run both servers on the same writable tree.

**To switch back**, stop GoTavern, back up the new state and start matching Node with the original launcher and paths. Reopen the saved chat. Restoring an old backup also discards later edits. See the [rollback checklist](docs/beta2-drop-in.md).

[Copy migration](docs/INSTALLATION.md#6-migrating-an-existing-sillytavern-installation) leaves the source read-only. [Docker on Linux amd64](docs/INSTALLATION.md#10-docker) uses `ghcr.io/cocokoishi/gotavern:v0.1.0-beta.2` and a persistent `/data` volume.

> The [GOAL.md §14](GOAL.md) standard is **not met**. The handoff checks use synthetic data and stock-created installations. A long-used private installation has yet to pass all checks together.

## Release status

[![GoTavern CI](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml) · [Beta 2 notes](docs/release-notes-v0.1.0-beta.2.md) · [Upstream commit `82b64a45c`](upstream/SILLYTAVERN_COMMIT)

Check the build with `gotavern version --json`. The HTTP `/version` route reports the SillyTavern identity expected by the browser.

## Compatibility

- **Data.** Keep the original directory layout. For services, set both `--configPath` and `--dataRoot` to absolute paths in standalone mode. Global mode ignores both flags.
- **Extensions.** [20 extensions](docs/beta2/oracle.md#checking-the-first-completion) and [Tavern Helper](docs/extension-route-coverage.md) were tested. [Stepped generation](docs/beta2/oracle.md#follow-up-generations) can continue after Stop. Reloading [Horae and Narrative Agent](docs/beta2/oracle.md#why-the-relay-request-can-change-size) can change prompts.
- **Translation.** [DeepL formality](docs/beta2-drop-in.md#deepl-formality) follows the startup configuration. An environment override takes precedence, including an empty value. See [six tested services](docs/beta2-drop-in.md#translation-services) and how Lingva errors and OneRing URLs work.
- **Images.** [AVIF stills](docs/beta2-drop-in.md#what-the-checks-cover) now work for character and persona uploads. Check the saved card after replacing an image, especially with animation or HDR.
- **Limits.** In-process ML and server plugins, including plugin-based LittleWhiteBox features, need Node. See the [1.19.1 ledger](docs/compatibility-matrix-1.19.1.md) for the tested scope.

## Performance

On a Beta 2 development build, the median time for a repeated 229-request workload fell from **95.08 ms to 7.12 ms** with gzip and **179.70 ms to 6.93 ms** with Brotli. This [paired test](docs/beta2/performance.md) measures the Go handler with warm embedded files. It excludes network, browser rendering and model inference.

<details>
<summary>Historical comparison with Node on SillyTavern 1.19.0</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="Paired benchmark, one shared runner, both servers from the same checkout: GoTavern cold-starts in 165 ms against Node's 14,515 ms (87.97x faster), holds 40.5 MB RSS against 915 MB (22.60x lighter), answers GET /version in 0.429 ms against 65.55 ms (152.9x faster) and GET / in 8.59 ms against 13.78 ms (1.60x faster). Axes start at zero." width="1200">
</picture>

| Metric | Pinned Node SillyTavern | GoTavern | How it was measured |
|---|---|---|---|
| Cold start to first `/version` 200 | 14,515 ms | **165 ms** | median of 3 alternating rounds with a fresh data root each round and no `config.yaml` |
| Resident memory (`VmRSS` from `/proc`) | 915 MB | **40.5 MB** | median of 6 samples across 3 rounds, at readiness and after 30 requests per path (60 per round) |
| `GET /version` latency | 65.55 ms | **0.429 ms** | median of 90 sequential requests (p95: 70.33 / 0.596) |
| `GET /` latency (HTML shell) | 13.78 ms | **8.59 ms** | median of 90 sequential requests including gzip CPU |

Memory is decimal MB (1 MB = 1,000,000 bytes). Times are milliseconds. [Raw record](tests/perf/q22-baseline.json) from `GoTavern smoke metrics` run `42012475880` at `f1396ce`, both servers on one runner. This comparison predates Beta 2.

- `/` includes gzip CPU. The historical comparison with the preceding build shows no improvement beyond run-to-run variation.
- Over ten minutes, Go RSS `-0.1 MB`, p95 `+0.35 ms`. Node RSS `-571.3 MB`, p95 `-3.29 ms`. [Method and limits](docs/performance.md).

</details>

## Evidence

[Compare the two stock versions](docs/beta2/oracle.md) across all 123 paired recordings. Historical regression counts for 1.19.0 include <!-- BEGIN GENERATED: provider-wire.summary -->`25` sources with recorded provider-wire captures; `262` recorded scenarios.<!-- END GENERATED: provider-wire.summary --> · <!-- BEGIN GENERATED: browser.sources -->`15`<!-- END GENERATED: browser.sources --> source pairs with generation and streaming browser comparisons · <!-- BEGIN GENERATED: startup.requests -->`353`<!-- END GENERATED: startup.requests --> startup requests compared at boot. See [`docs/compat-matrix.md`](docs/compat-matrix.md), [`docs/surface-coverage.md`](docs/surface-coverage.md), [`docs/goal-scorecard.md`](docs/goal-scorecard.md).

## Contributing

- [Installation](docs/INSTALLATION.md) · [Performance evidence](docs/performance.md)
- [Compatibility standard](docs/SEMANTIC-COMPATIBILITY.md) · [Evidence scorecard](docs/goal-scorecard.md)
- [Test tiers and the Node oracle](docs/development-loop.md)

## License

**AGPL-3.0**, consistent with the SillyTavern frontend it serves. The root [`LICENSE`](LICENSE) is copied from the pinned SillyTavern source, and every release archive ships `THIRD_PARTY_NOTICES.txt`.
