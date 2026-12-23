# GoTavern v0.1.0-beta.2

[中文安装与回退指南](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/README.zh-CN.md) · [Install](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/INSTALLATION.md) · [Compatibility](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/compatibility-matrix-1.19.1.md) · [Release verification](https://github.com/cocokoishi/GoTavern/blob/main/docs/beta2/same-sha-evidence.md)

**Beta 2 is a prerelease for [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17).** It runs the original browser UI with a Go backend. Your characters, chats, worlds and presets stay in SillyTavern's file formats. The native packages include the runtime and tokenizers. No Go, Node or npm installation is required.

Select `v0.1.0-beta.2` explicitly. Unpinned installers and the Docker `latest` tag follow the stable channel. Beta 1 used a different upstream version, 1.19.0.

## What changed

- **Conversations and imports.** Concurrent group creation and chat imports reserve distinct names. Chat replacement avoids rereading the old history while keeping integrity checks and atomic writes. Unicode chat previews, searches, typed group identifiers and international backup names follow the pinned server more closely.
- **Images.** AVIF stills now work when creating a character, replacing a cropped avatar or uploading a persona. The handoff test opens the saved PNGs again in stock SillyTavern and checks the unknown extension data. An invalid reserved overwrite name no longer creates a new portrait.
- **Provider responses.** The Go transport preserves the stock compression offer and custom overrides. It decodes Brotli, gzip and both forms of DEFLATE as data arrives. The [paired checks](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/tools/scoped/check-provider-codings.mjs) cover 31 cases, including gzip responses flushed without a trailer, a stream event delivered before the provider finishes and a disconnect observed at the provider. Unknown codings and encoding lists pass through unchanged.
- **Workers AI.** The [browser check](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#workers-ai-account-selection) now enters the account ID, loads the model list and checks both streamed and ordinary requests. It verifies that Stop disconnects the provider stream.
- **Tavern Helper.** The [browser comparison](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#tavern-helper-in-a-selected-chat) checks images, variables saved to the selected chat, model discovery, generation and restart. Scripts that require a live CDN need a separate check.
- **Extension checks.** All 20 locked extensions now have separate generation and cancellation checks on Linux. The verifier [compares the first completion](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#checking-the-first-completion) even when a model lookup arrives first. It also checks that the browser emitted the Stop event and the streaming peer observed a disconnect.
- **Translation.** LibreTranslate and DeepLX keep arrays intact. OneRing replaces the configured query. Lingva preserves the stock error response, and Yandex handles Unicode strings and empty fields. [DeepL formality](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2-drop-in.md#deepl-formality) now follows the startup configuration for all nine eligible language codes. Restart after editing `deepl.formality`.
- **Repeated page requests.** The server caches compressed copies of embedded frontend files on demand. Local edits still take precedence. In a [229-request Linux benchmark](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/performance.md), median warm Go handler time fell from 179.70 to 6.93 ms with Brotli and from 95.08 to 7.12 ms with gzip. This measures server work only. The first request still pays for compression. Caching both encodings of all eligible files retains about 6.6 MiB of payloads plus overhead.
- **Docker.** The Linux amd64 check reaches the server from the host, saves a setting, replaces the container and reads it back from the same volume. Use the [loopback and persistent-volume example](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/INSTALLATION.md#10-docker) with `ghcr.io/cocokoishi/gotavern:v0.1.0-beta.2`.

## Install or upgrade

**Fresh install.** Download the archive below for your OS and CPU, verify it and extract it into an empty directory. Keep `src/tokenizers/` beside the executable. Run `Start.cmd` on Windows or `./start.sh` on Linux and macOS, then open [the local UI](http://127.0.0.1:8000/). The installers also accept `-Version v0.1.0-beta.2` on Windows or `--version v0.1.0-beta.2` on Unix.

**Existing installation.** Stop the server and back up `config.yaml`, all data roots and custom files. Try a separate copy first. Check that any absolute paths point to the copy. Extract the package elsewhere, then copy the executable and its matching `src/tokenizers/` into the stopped installation. Keep the original launchers, configuration and browser files.

1. From that directory, check `gotavern version --json` and `gotavern assets verify`. The browser's `/version` endpoint still reports SillyTavern.
2. Start the executable. Save a message, restart and check both the edited chat and an unrelated one.
3. To roll back, stop GoTavern and take a fresh snapshot. Start the matching Node server with its original paths and reopen the edited chat. Restoring an older backup discards later changes. Never run both servers on the same writable directory.

## Known limitations

- **OpenAI presets.** After renaming a preset, wait for **Preset updated** before exporting. [Both servers can export an incomplete file](https://github.com/cocokoishi/GoTavern/blob/main/docs/beta2/oracle.md#export-after-rename) while the final save is pending. If you downloaded it immediately, check the saved settings and export again.
- The [private installation check in GOAL.md §14](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/GOAL.md) remains **not met** (`PRIVATE_NOT_RUN`). The tests use synthetic data, installations created by stock Node and browser-created content. Scope varies by provider and extension.
- Arbitrary Node server plugins and in-process ML inference require the original runtime. Native desktop extension checks on Windows x64, Intel Mac and Apple silicon cover two examples, RPG Companion and Horae. The 20-extension checks run on Linux.
- [Stepped generation](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#follow-up-generations) can schedule a follow-up after Stop. Check the chat before retrying. The initial request is verified separately from any follow-up.
- With [Horae and Narrative Agent](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#why-the-relay-request-can-change-size) enabled together, the order in which they finish loading can change whether the final request includes Horae’s system message. Check the prompt after a reload.
- In the [22-extension test](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/beta2/oracle.md#combined-session-with-22-extensions), both Go and stock Node reported a scroll-handler error from `recast-post-processing`. Check scroll position when using this extension. Features requiring live third-party services need separate verification.
- First start can update configuration and seed missing files. As in stock, a fully received but rejected persona upload can occupy space in `data/_uploads/` until the next start. Image checks describe tested formats, dimensions, colors and metadata. Encoded bytes can differ from Jimp.
- Crash tests cover application-level saves. Keep independent backups for power loss, storage failures and operator mistakes.

## Checksums

Use `checksums.txt` to verify the native archive before extraction. Linux and macOS use `.tar.gz` and Windows uses `.zip`, each available for amd64 and arm64. Choose a native package from **Assets**. GitHub's source archives omit the prebuilt executable. The [manual download guide](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/INSTALLATION.md#verify-a-manual-download) includes checksum commands for all three systems.
