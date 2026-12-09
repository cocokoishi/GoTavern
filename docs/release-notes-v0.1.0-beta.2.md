# GoTavern v0.1.0-beta.2: move between Node and Go without moving your data

Beta 2 targets **SillyTavern 1.19.1**, pinned to commit `82b64a45c34facbc98ff4b9f33c067d3ccab6a17`.
Its stable-channel release is gated on the final binary, not on previews. The upgrade is designed to let
you switch the server while keeping the original browser UI, configuration and data formats, and then
switch back without a data export. Beta 1 was pinned to 1.19.0; its results do not qualify this pairing.

## What changed

- **Existing conversations and settings read more like the original.** GoTavern now matches the pinned
  Node implementation on Unicode chat previews and queries, several legacy JSON and JSONL decoding
  paths, typed group identifiers, international backup names, and preset and world-book listing order.
  These changes affect how existing data is interpreted, not the required on-disk formats.
- **Concurrent saves and imports preserve more data.** Parallel group creation and chat imports no longer
  let distinct items claim the same destination and overwrite one another. Chat replacement avoids
  rescanning old history while keeping the atomic-write and integrity checks. Search also avoids
  rescanning older messages when their files have not changed.
- **GoTavern spends less work on repeated reads.** Card reads copy less data, settings-only saves can
  reuse verified preset responses, and simultaneous requests for the same uncached gallery can share
  decoding work. Cached image metadata is discarded when its source has changed. JPEG thumbnail
  generation preserves the intended RGB values for transparent source pixels more closely.
- **The compatibility checks now exercise a real handoff.** The packaged build is checked against a
  representative installation created by the original Node server. The route is Node to Go, back to
  Node, and then to Go again. The checks include authenticated reads of existing data, writes by both
  runtimes, and restart behavior. The concurrent and crash gates are separate from the frontend and
  provider checks.

## Install or upgrade

Stop your running SillyTavern process and back up `data/` and `config.yaml` before replacing the backend.
Extract the matching archive into a separate directory, then copy the GoTavern binary and the archive's
`src/tokenizers/` into the existing installation. Run `gotavern version --json` to check the upstream
version and commit, then `gotavern assets verify` to check the installed tokenizers. There is no need to
overwrite the existing launch scripts, `public/`, configuration, or chats. For rollback, stop
GoTavern and start the original Node server on the same installation; use the backup if you want to undo
changes made since the switch. Do not run the two backends concurrently against the same data directory.

For a separate installation or a version-pinned upgrade, use `install.sh --version v0.1.0-beta.2` on Unix
or `install.ps1 -Version v0.1.0-beta.2` on Windows. See the [installation contract](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/INSTALLATION.md) for
supported entry points and paths.

## Known limitations

- Compatibility is measured on synthetic data, representative installations produced by the pinned
  Node server, and specific captured behavior. The real, long-used private user directory required by
  [GOAL.md §14](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/GOAL.md) has not been qualified. The [compatibility matrix](https://github.com/cocokoishi/GoTavern/blob/v0.1.0-beta.2/docs/compatibility-matrix-1.19.1.md)
  names the remaining partial behaviors and does not promise that every extension or provider works.
- Native archive boot tests cover the packaged runtime, not the full third-party extension lifecycle.
  In particular, the macOS ARM64 third-party extension lifecycle has not been verified.
- A first start may add fresh-install scaffold files to `data/`. An application crash test verifies
  writes that the application had acknowledged; it is not a guarantee against a host power loss or
  concurrent writers from two different server processes.

## Checksums

Verify the downloaded archive against the release's `checksums.txt`. The release set contains Linux
amd64/arm64 and macOS amd64/arm64 tarballs, and Windows amd64/arm64 ZIPs. The installers verify the
archive digest before installation and do not build from source as a fallback.
