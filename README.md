# GoTavern

[简体中文](README.zh-CN.md) · [Download Beta 2](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) · [Installation guide](docs/INSTALLATION.md) · [Compatibility](#compatibility)

Run **SillyTavern 1.19.1** with a single Go process. GoTavern serves the original web interface and reads your characters, chats, worlds and presets directly. Native packages include the tokenizer data. You need no Go, Node.js or npm installation.

## Install

**Beta 2 is the [current stable release](https://github.com/cocokoishi/GoTavern/releases/latest).** Both default installers and Docker `latest` select it. Pin `v0.1.0-beta.2` to stay on this build after future releases. Choose a native archive from the [release assets](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) and [verify its checksum](docs/INSTALLATION.md#verify-a-manual-download).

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

### Linux benchmark

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="Linux amd64, GoTavern versus Node on one runner. Startup 30 ms vs 9,886 ms (329.5x faster), RSS 22.9 MB vs 1,268 MB (Node used 55.37x as much memory), GET /version 0.311 ms vs 27.04 ms (86.98x faster), GET / 3.25 ms vs 9.87 ms (3.03x faster)." width="1200">
</picture>

[Measurements and limits](#performance) · Linux amd64, fresh profiles, extensions disabled.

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

[![GoTavern CI](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/cocokoishi/GoTavern/actions/workflows/ci.yml) · [Beta 2 notes](docs/release-notes-v0.1.0-beta.2.md) · [Release verification](docs/beta2/same-sha-evidence.md) · [Upstream commit `82b64a45c`](upstream/SILLYTAVERN_COMMIT)

`gotavern version --json` identifies this build. HTTP `/version` identifies SillyTavern.

## Compatibility

- **Data.** In standalone services, use absolute paths for `--configPath` and `--dataRoot`. Global mode ignores both.
- **OpenAI presets.** After renaming, wait for **Preset updated** before [exporting](docs/beta2/oracle.md#export-after-rename).
- **Extensions.** [20 extensions](docs/beta2/oracle.md#checking-the-first-completion) and [Tavern Helper](docs/extension-route-coverage.md) were tested. [Stepped generation](docs/beta2/oracle.md#follow-up-generations) can continue after Stop. Reloading [Horae and Narrative Agent](docs/beta2/oracle.md#why-the-relay-request-can-change-size) can change prompts.
- **Translation.** [DeepL formality](docs/beta2-drop-in.md#deepl-formality) uses the startup config unless overridden, even by an empty environment value. See [six tested services](docs/beta2-drop-in.md#translation-services).
- **Images.** [AVIF stills](docs/beta2-drop-in.md#what-the-checks-cover) now work for character and persona uploads. Check the saved card after replacing an image, especially with animation or HDR.
- **Limits.** In-process ML and server plugins, including plugin-based LittleWhiteBox features, need Node. See the [1.19.1 ledger](docs/compatibility-matrix-1.19.1.md) for the tested scope.

## Performance

We compared the released Linux amd64 binary with pinned Node on one host in [run `51182500941`](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941) at `75506bc`. Both used the same minimal configuration. Memory is decimal (1 MB = 1,000,000 bytes).

| Metric | SillyTavern 1.19.1 (Node) | GoTavern Beta 2 | How it was measured |
|---|---:|---:|---|
| Cold start to first `/version` 200 | 9,886 ms | **30 ms** | median of 3 alternating rounds with fresh data and the same config |
| Resident memory (`VmRSS` from `/proc`) | 1,268 MB | **22.9 MB** | median of 6 samples at readiness and after 30 requests per path (60 per round) |
| `GET /version` latency | 27.04 ms | **0.311 ms** | median of 90 sequential requests (p95: 28.66 / 0.642) |
| `GET /` latency (HTML shell) | 9.87 ms | **3.25 ms** | median of 90 sequential requests including gzip CPU |

In a separate ten-minute run, the last RSS sample was **22.1 MB** for Go (`+0.4 MB` from the first sample) and **334.8 MB** for Node (`-867.8 MB`). The `/version` p95 changed by `+0.52 ms` and `-1.15 ms` respectively. The [eight-account test](docs/beta2/same-sha-evidence.md) measures an hour of mixed use. The hosts and configurations changed between releases, so we claim no improvement over previous Go builds for these four metrics.

[Raw samples](tests/perf/q22-baseline.json) · [Method and limits](docs/performance.md) · [Separate 229-request cache benchmark](docs/beta2/performance.md). The tests exclude browser rendering and model inference.

## Evidence

[Compare the two stock versions](docs/beta2/oracle.md) across all 123 paired recordings. Historical regression counts for 1.19.0 include <!-- BEGIN GENERATED: provider-wire.summary -->`25` sources with recorded provider-wire captures; `262` recorded scenarios.<!-- END GENERATED: provider-wire.summary --> · <!-- BEGIN GENERATED: browser.sources -->`15`<!-- END GENERATED: browser.sources --> source pairs with generation and streaming browser comparisons · <!-- BEGIN GENERATED: startup.requests -->`353`<!-- END GENERATED: startup.requests --> startup requests compared at boot. See [`docs/compat-matrix.md`](docs/compat-matrix.md), [`docs/surface-coverage.md`](docs/surface-coverage.md), [`docs/goal-scorecard.md`](docs/goal-scorecard.md).

## Contributing

- [Installation](docs/INSTALLATION.md) · [Performance evidence](docs/performance.md)
- [Compatibility standard](docs/SEMANTIC-COMPATIBILITY.md) · [Evidence scorecard](docs/goal-scorecard.md)
- [Test tiers and the Node oracle](docs/development-loop.md)

## License

GoTavern and the bundled SillyTavern frontend use [AGPL-3.0](LICENSE). Archives include `THIRD_PARTY_NOTICES.txt`.
