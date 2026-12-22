# Trying GoTavern in an existing SillyTavern folder

This guide covers the [Beta 2 prerelease](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2). The reference is [SillyTavern 1.19.1 at `82b64a45`](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17). A moving branch with the same version string is not necessarily the same code. Check the [version and commit](INSTALLATION.md#verify-the-upstream-pin) of your own download.

## Pick the right install

| What you have | What to do |
|---|---|
| A working Node installation | For a **local trial**, stop Node, follow the backup steps below and try the bare executable on a disposable copy. Put it next to `server.js` and run `./gotavern` or `.\gotavern.exe` without arguments. Keep the original launchers, dependencies and tokenizers. |
| A fresh folder or a reproducible deployment | Use the **native archive for your OS and CPU**, not GitHub's source ZIP. [Verify the checksum](INSTALLATION.md#verify-a-manual-download), extract separately and follow the [two-part installation](INSTALLATION.md#71-replace-the-server-in-an-existing-folder). The binary and its matching `src/tokenizers/` go together. Run `./gotavern assets verify` (Windows: `.\gotavern.exe assets verify`) from the installation before use. |
| Custom UI, tokenizers, plugins or an external data root | Keep the originals. Check paths and plugin requirements below before switching. The installers treat `src/tokenizers/` as replaceable release data, not a directory for user files. |

A working bare launch does **not** mean the full package is present. Stock supplies nine tokenizer files. When the entire `src/tokenizers/tiktoken` directory is absent, GoTavern can use matching rank tables in the stock `node_modules/tiktoken`. It does not ignore a partially copied directory. For Qwen2, Command R, Command A, NeMo and DeepSeek, cold-cache behavior also depends on the [packaged tokenizer data](../upstream/tokenizers/PROVENANCE.md) and download settings. Without usable data, a request can fall back to Llama 3 tokenization. `X-GoTavern-Tokenizer-Exact: true` signals a detected tokenizer directory, not a checksum or a guarantee about each model. A stock-only tree is not expected to pass the full 23-entry package check.

## Rehearse the switch and the rollback

1. Stop Node. Back up the installation, config, accounts, **all** data roots, custom files and launchers. Take a consistent copy with the server stopped. Make sure the copy's config and launch flags point to copies of the data, not the live original. Never run both writers against the same data.
2. Start GoTavern on the copy. Open an existing chat and an unrelated one. Save a distinctive message to the first, restart GoTavern and check both. If you use multiple accounts, repeat with a second account that has similarly named files.
3. Stop GoTavern and take a fresh snapshot. Start the matching Node server with its original launcher, config and paths. Reopen the new message and check that the unrelated chat is unchanged. Keep your original browser profile and URL for preferences held by the browser. [Rollback checklist](INSTALLATION.md#9-rollback-to-sillytavern).
4. Restoring an **older** snapshot loses later changes. Only do that deliberately, offline. An account ZIP is not an installation backup: the [two-account handoff test](../tools/scoped/check-account-backup-handoff.py) verifies a streamed export and offline restoration into a copy with an **existing** account store. It does not reconstruct accounts, credentials or server configuration and does not test a server-side restore endpoint.

On Linux x64, the [zero-argument handoff](../tools/scoped/check-native-chat-handoff.mjs) verifies local chat reads, writes, tokenizer calls and a return to stock. The tests use synthetic data. They do not establish that every private installation, operating system or extension can switch safely.

## What the checks cover

The observations below identify the development builds they measured. The [release notes](release-notes-v0.1.0-beta.2.md) describe the changes in the packaged version. Use the [compatibility ledger](compatibility-matrix-1.19.1.md) to check scope and the release evidence to identify the exact packages tested.

- **AVIF stills.** [The original failure](https://github.com/cocokoishi/GoTavern/actions/runs/51015028931) returned a character name without saving the PNG. [Linux rerun on ec0768d2](https://github.com/cocokoishi/GoTavern/actions/runs/51015738761) matched all decoded color and alpha bytes for a 32×24 still, its 20×16 crop, and a persona upload. It rejected truncated input, preserved an unknown extension field and reopened both characters under Go and Node. The [stock sample](../tests/compat/avif/stock.json) covers neither animation nor HDR.
- **WebP colors.** On `c0c09f35`, character avatar replacement and persona upload each matched stock for 21 synthetic stills without cropping and 21 with an ordinary crop. These comparisons used decoded RGBA, including alpha, with zero tolerance. They do not establish identical PNG file bytes, arbitrary resizing or EXIF orientation.
- **Browser extensions.** On `ea4c4403`, Chromium checked a settings toggle through restart and handback in both directions for RPG Companion 3.7.4 (`9c480095`, `showUserStats`) and Horae 1.15.1 (`7a885989`, `showTopIcon`). The optional ComfyUI workflow request was blocked. This check covers settings only. Discovery of [20 locked clients](../tests/browser/third-party-extensions.lock.json) does not verify all of their features. Node server plugins require Node.
- **Provider responses.** An earlier Chutes simulation at `4dec59f4` found a negotiation mismatch. Go sent only gzip. [Linux run 51019086182](https://github.com/cocokoishi/GoTavern/actions/runs/51019086182) checks the shared transport on 15 paired custom endpoint and proxy cases, including the stock `gzip, deflate, br` offer, explicit overrides, the first compressed stream event and cancellation. The [recordings](../tests/compat/provider-codings/stock.json) come from a local peer. Individual providers, including Chutes, still need their own evidence.
- **Repeated encoding headers.** On [the initial build](https://github.com/cocokoishi/GoTavern/actions/runs/51034696863) a proxied reply with separate gzip and Brotli fields returned HTTP 200 with no bytes. [The corrected build](https://github.com/cocokoishi/GoTavern/actions/runs/51035120478) returned the original 33 bytes like stock. Unknown codings and coding lists pass through as received. This does not add a Zstandard decoder.
- **Gzip endings.** A provider can finish sending the HTTP response without writing the usual gzip trailer. [The initial comparison](https://github.com/cocokoishi/GoTavern/actions/runs/51042604583) found five JSON requests returning 502 and one stream timing out. [The rerun](https://github.com/cocokoishi/GoTavern/actions/runs/51044052491) matched all 31 cases, including the complete 120-byte event stream. The [Go decoder](../internal/outbound/gzip.go) distinguishes the end of the HTTP response from an interrupted transfer. It keeps checksum errors visible when a complete trailer is present. A missing trailer means there is no checksum to verify.
- **Horde image cancellation.** On `2e1df763`, closing an authenticated HTTP request while a local mock held the poll or result reply triggered one cancellation for the known generation ID, as observed on stock. Without an ID there is no job identifier to cancel. A sent cancellation is not proof a live provider stopped or refunded the job.
- **Platforms.** PowerShell tests under Linux exercise installer logic, not Windows filesystem behavior. A cross-compiled executable is not a native runtime test. Use platform-specific release evidence for the exact package, not a successful build alone.

## Translation services

If translation changes after switching servers, check the configured endpoint, the target language code and any environment override. Test with a short, non-sensitive string first.

| Service | Behavior to check |
|---|---|
| LibreTranslate | Set the server URL. The request includes `api_key` even when it is empty. A list of strings stays a list. |
| DeepLX | The server receives JSON. A list of strings stays a list and the string codes `zh-CN` and `zh-TW` map to `ZH`. |
| OneRing | Put the translation endpoint in the URL setting. Stock replaces the entire query with `text`, `from_lang` and `to_lang`, so extra options in the query are lost. |
| Lingva | Check the service's HTTP status if an error body contains a translation. The browser receives HTTP 500 when the peer returns HTTP 500, even with valid JSON. |
| Yandex | Pass chunks as a list to keep each chunk intact. A single string creates one form field per Unicode code point. |
| DeepL | Choose the free or pro endpoint for your key and check the formality rules below. |

[Linux run 51031684287](https://github.com/cocokoishi/GoTavern/actions/runs/51031684287) on `b3b5c1a3` compared
[24 DeepL cases](../tests/compat/deepl/stock.json) and [19 other cases](../tests/compat/translation/stock.json)
against SillyTavern 1.19.1. Both servers sent 42 requests. A non-iterable Yandex input stopped before any
request. The peers checked the targets, all 306 header values and exact body bytes. The peers run locally
with synthetic keys. These checks cover request and error handling only. Google and Bing remain unimplemented.

## DeepL formality

Edit the existing `deepl` section in `config.yaml` and restart GoTavern. For example, to request a preference for formal translations, use this setting.

```yaml
deepl:
  formality: prefer_more
```

The [stock defaults](../upstream/default/config.yaml) list `default`, `more`, `less`, `prefer_more` and `prefer_less`. An explicitly set `SILLYTAVERN_DEEPL_FORMALITY` environment variable takes precedence over the file, including when the variable is empty. Unset the variable to use the file again.

Stock sends this field for `de`, `fr`, `it`, `es`, `nl`, `ja`, `ru`, `pt-BR` and `pt-PT`. It maps `zh-CN` and `zh-TW` to `ZH` and omits the field for both. [Linux run 51027415223](https://github.com/cocokoishi/GoTavern/actions/runs/51027415223) replayed all [24 recorded requests](../tests/compat/deepl/stock.json) against Go and stock. They exercise the free and pro endpoints on separate local listeners. They check what the server sends. They cannot tell you whether a paid plan supports a language.
