# GoTavern Installation, Update and Migration Contract

This document specifies the **end-user delivery experience**. It is not merely packaging advice: these flows are release gates.

GoTavern targets SillyTavern users, not Go developers. A normal production installation must not require Go, Node.js, npm, pnpm, Python or a compiler.

## 1. Supported ways to obtain GoTavern

Stable releases provide three first-class paths:

1. **One-line installer** (`install.sh` / `install.ps1`): downloads a prebuilt GitHub Release asset and verifies its checksum.
2. **Manual GitHub Release download**: download the archive for the operating system/architecture, [verify it](#verify-a-manual-download), extract it, run `start.sh` / `Start.cmd` or the binary directly.
3. **Container image**: the release workflows publish versioned images to
   `ghcr.io/cocokoishi/gotavern`. For a reproducible deployment, use an explicit published version tag.

   **The stable channel controls `releases/latest` and the Docker `:latest` alias.**
   Both workflows use [the same tag classifier](../scripts/classify-version-tag.sh). A plain
   `v<major>.<minor>.<patch>` tag is stable, as is an exact version explicitly listed by that classifier.
   Other version tags with an alpha, beta, release-candidate, or build suffix are prereleases.
   Both `v0.1.0-beta.1` and `v0.1.0-beta.2` require a version-pinned install. Installing without
   a version selects the latest stable release.

Building from source is a developer workflow and must never be required as an implicit fallback when a release asset is missing.

Installer scripts never fall back to cloning or compiling source: a missing asset is a named error, not an implicit build.

---

## 2. Native release matrix

Every stable release must publish these canonical asset names:

```text
gotavern-linux-amd64.tar.gz
gotavern-linux-arm64.tar.gz
gotavern-darwin-amd64.tar.gz
gotavern-darwin-arm64.tar.gz
gotavern-windows-amd64.zip
gotavern-windows-arm64.zip
checksums.txt
```

At minimum Linux amd64/arm64 and Windows amd64 are hard release gates. Other listed targets remain expected unless a documented dependency constraint temporarily blocks them.

Canonical names are important because installers use stable GitHub `releases/latest/download/...` URLs and should not need the GitHub API or `jq` just to discover an asset.

Each archive contains immutable release material such as:

```text
gotavern                 # gotavern.exe on Windows
start.sh                  # Unix archives
Start.cmd                 # Windows archives
LICENSE
THIRD_PARTY_NOTICES.txt   # when needed
BUILD-INFO.txt            # GoTavern version + pinned ST version/SHA
```

**Do not package live `config.yaml`, `data/`, extension repositories or certificates in a way that archive extraction can overwrite an existing installation.** Fresh runtime state is created by the binary from its embedded pinned SillyTavern defaults.

### Verify a manual download

Download the archive for your OS and CPU **and** `checksums.txt` from the same official GitHub release into an empty folder. In that folder, set the filename below to the archive you selected. Continue to extraction only on `Verified`; otherwise stop. This checks the downloaded archive, not the installed tokenizers.

Linux or macOS:

```sh
(
  set -eu
  asset=gotavern-linux-amd64.tar.gz
  expected=$(awk -v f="$asset" 'NF==2 && ($2==f || $2=="*" f) { n++; h=$1 } END { if (n!=1 || length(h)!=64 || h ~ /[^0-9A-Fa-f]/) exit 1; print tolower(h) }' checksums.txt)
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$asset")
  else
    actual=$(shasum -a 256 "$asset")
  fi
  [ "${actual%% *}" = "$expected" ]
  echo "Verified: $asset"
)
```

Windows PowerShell:

```powershell
$asset = 'gotavern-windows-amd64.zip'
$entry = '^(\S+) [ *]' + [regex]::Escape($asset) + '$'
$lines = @(Get-Content -LiteralPath checksums.txt -ErrorAction Stop | Where-Object { $_ -cmatch $entry })
if ($lines.Count -ne 1) { throw "Expected one checksum for $asset" }
$expected = [regex]::Match($lines[0], $entry).Groups[1].Value
if ($expected -notmatch '^[0-9a-f]{64}$') { throw "Invalid checksum for $asset" }
if ((Get-FileHash -LiteralPath $asset -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) { throw "Checksum mismatch: $asset" }
"Verified: $asset"
```

---

## 3. Installer behavior

### Verify the upstream pin

Run `./gotavern version --json` (Windows PowerShell: `.\gotavern.exe version --json`).
Compare `sillytavern_version` with the Node installation you are replacing. If that
installation is a Git checkout, compare `sillytavern_commit` with `git rev-parse HEAD`
run in that checkout. If they differ, this is not the tested pairing; verify it on
a copy of your installation before letting GoTavern write to your live data.

### Unix-like systems

Install a published release into the directory you are in. Pinning a version is recommended for a reproducible
deployment or a rollback target; omitting the flag resolves `releases/latest`, the same URL a browser would open.

```sh
mkdir GoTavern
cd GoTavern

curl -fsSL https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.1/install.sh | sh -s -- --version v0.1.0-beta.1
```

The pinned example fetches the already published [`v0.1.0-beta.1`](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.1)
and its matching installer script, not a build from this branch. Use `--version` to select a different
published rollback tag. Without a pin, GitHub's latest-release endpoint excludes prereleases such as beta.1.

Default installation directory — **the caller's current working directory**:

```text
$(pwd -P)
```

Both installers behave the same way there: the directory the user `cd`s into is the directory GoTavern lands
in. `--dir` remains an **advanced override** — for example to keep several installs side by side — and the
normal invocation does not need it:

```sh
sh install.sh --version v0.1.0-beta.1 --dir "$HOME/servers/GoTavern"
```

The Unix installer never takes over an unrelated `start.sh`, including the existing SillyTavern
launcher. When that name is taken, it uses `start-gotavern.sh`; if both names are occupied by
unrelated files, it points directly to `gotavern`. Use the command printed by the installer to start
GoTavern. Keep the original launcher so you can stop GoTavern and switch back to Node later.

`scripts/test-install-sh.sh` verifies the working-directory default, the `--dir` override, preservation
of config and data, and that install and re-install leave existing user launchers and launcher symlinks
alone. Uninstall is a directory removal by the operator for a standalone installation; do not remove
a shared SillyTavern directory just to uninstall GoTavern.

### Windows PowerShell

An existing custom `Start.cmd` is preserved; the installer uses `Start-GoTavern.cmd` instead.
If both names are already occupied, run `gotavern.exe` directly. The installer prints the path to use.
The stock SillyTavern `Start.bat` also remains untouched, so it can still launch Node after GoTavern is stopped.

Install a published release into the directory you are in. As on Unix, pinning a version is recommended for a
reproducible deployment or a rollback target; omitting the flag resolves `releases/latest`.

```powershell
mkdir GoTavern
cd GoTavern

irm https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.1/install.ps1 -OutFile install.ps1
.\install.ps1 -Version v0.1.0-beta.1
```

As on Unix, the example pins the already published beta.1 and its matching script, not a build from
this branch. Use `-Version` to select a different published rollback tag.

Default installation directory — **the caller's current working directory**:

```text
(Get-Location).Path
```

It is `Get-Location`, deliberately, and not the script's own directory: `C:\Tools\install.ps1` invoked from
`D:\Target` installs into `D:\Target`. The directory you `cd` into is the directory GoTavern lands in.

`-InstallDir` remains available as an **advanced override** — for example to keep several installs side by
side — and the normal invocation does not need it:

```powershell
.\install.ps1 -Version v0.1.0-beta.1 -InstallDir "D:\Servers\GoTavern"
```

The install location contract is executed, not asserted in prose: `scripts/test-install-ps1.ps1` includes tests
against a loopback mirror and a synthetic release — no `-InstallDir` installs into the current working
directory and creates nothing at the old default, `-InstallDir` wins and leaves the working directory alone,
an existing `config.yaml` and `data\` survive both an install and an upgrade byte-for-byte, and invoking the
script by absolute path from another directory installs into that directory rather than beside the script.

**Upgrading** is the same command re-run in the same directory. Only immutable release files
(`gotavern.exe`, `LICENSE`, notices, `BUILD-INFO.txt`, `src/tokenizers/`) are replaced;
`config.yaml`, `data\`, `extensions\` and `certs\` are never deleted, never rewritten, and the target
directory is never rebuilt.

### Required installer properties

Installers must:

- detect supported OS and architecture;
- select the canonical prebuilt archive;
- support latest stable and an explicit release tag;
- download `checksums.txt` from the same release;
- verify SHA-256 before installing anything;
- install `src/tokenizers/` (the pinned SillyTavern layout, and the path the runtime prefers) as immutable
  release data, and refuse an archive that lacks it;
- use a temporary directory for download/extraction;
- replace immutable executable/launcher files only after successful verification;
- preserve user config/data/extensions/certs on re-run;
- not require root/admin by default;
- not modify shell profiles/PATH automatically;
- not install Go/Node/Git automatically;
- not compile source as fallback;
- report an unsupported architecture or missing release clearly;
- clean temporary files on normal/error exit where feasible.

For an executable update, download and verify first and then replace the old executable atomically or with the safest platform-equivalent sequence possible.

### 3.1 Mirrors and air-gapped installs

Both installers accept `GOTAVERN_RELEASES_BASE_URL`. When it is set it **replaces** the computed GitHub release base URL for **both** forms:

- the latest form, which requests `<base>/latest/download/`;
- the explicit-tag form, which requests `<base>/<tag>/`.

A mirror must therefore serve both shapes, with the canonical asset names from §2 and a `checksums.txt` in `sha256sum` format (`<64 hex characters>  <asset name>`, no `./` prefix). For a mirror, the Unix installer drops the `--https-only` flag it uses when downloading from GitHub, because a loopback or intranet mirror is a legitimate plain-http target; the Windows installer's `Invoke-WebRequest` never enforced a scheme, so its only change is the URL.

This is a **mirror / air-gapped install** feature, not a test hook, and it does not weaken any check:

- checksum verification stays mandatory and unconditional, from the same release the archive came from;
- there is **no fallback to compiling source**, with or without a mirror;
- a missing `checksums.txt`, a missing entry for the asset, or a mismatched digest each abort the install and install nothing;
- when the variable is unset, every URL and flag is byte-identical to the previous behaviour.

**Status of the two installers.** BOTH are executed by release qualification, against a loopback mirror serving the archives a release build produced in the same run. scripts/qualify-install.sh qualifies install.sh; scripts/qualify-install.sh --powershell qualifies install.ps1 under pwsh with the SAME mirror builder and the SAME assertion set, so the two cannot drift apart in what they claim. Both are held to: the mirror served the metadata and archive requests (so an ignored seam shows up as a missing request rather than as a successful install from github.com), a tampered archive aborts and installs nothing, 	okenizers/ is installed beside the binary, ssets verify passes from the installed prefix before and after an upgrade, and a re-install and a rollback preserve a user file and config.yaml byte for byte.

Running install.ps1 under pwsh on Linux executes the download, checksum, install, update and rollback logic but cannot reach four Windows-only behaviours. THEY ARE NO LONGER UNEXECUTED: `release-qualification.yml`'s `qualify-windows-amd64` job runs `scripts/qualify-install-windows.ps1` on a Windows runner, and each of those four is now an assertion (release checklist item 14):

- **replacing a RUNNING gotavern.exe**: the job starts the installed server, runs the installer over it, and requires the documented refusal -- non-zero exit, a message naming the replacement step and the running case, the process still alive, the exe byte-identical, no staging file left, and `/version` still answering. It then stops the server and requires the update to replace the binary (`older -> newer`) and `assets verify` to pass afterwards;
- **Windows path separators and drive letters**: the install directory is a real `C:\...` path, so `Join-Path` produces `\` and every later assertion uses that path; a temp path containing a space is a hard failure rather than a silently weakened `cmd.exe` assertion;
- **the registry, shortcuts, `$env:LOCALAPPDATA`, Start Menu entries**: asserted as the NEGATIVE claim, which is what "the installer does none of these" is -- the Uninstall registry subkeys and the Start Menu Programs folder are snapshotted before and after and must be identical;
- **cmd.exe itself**: `Start.cmd` is launched through `cmd /c` with an argument and must report the installed version, which exercises its `cd /d "%~dp0"` and `"%~dp0gotavern.exe" %*`.

What remains unexecuted on Windows, stated so it is not implied: the real `github.com` release URL (every install in the job goes through the loopback mirror seam, and the mirror's request log must contain every request, so a bypass fails rather than silently succeeding), elevation and other-user installs, Windows ARM64 on an x64 runner, proxy/TLS behaviour, and an update across different upstream baselines.

---

## 4. First start

The native binary with no subcommand starts the normal server:

```sh
./gotavern
```

or on Windows:

```powershell
.\gotavern.exe
```

Launchers simply execute the adjacent binary while making the installation directory the predictable runtime root:

```sh
./start.sh
```

```cmd
Start.cmd
```

A fresh empty installation must behave like a fresh pinned SillyTavern installation:

- create/migrate `config.yaml` using the pinned `default/config.yaml` semantics;
- create the configured data root;
- initialize account/user storage;
- create required per-user directories;
- seed indexed pinned `default/content/**` and `default/scaffold/**` content according to the upstream content-manager rules;
- provide the pinned frontend and generated `lib.js` without Node/Webpack at runtime;
- print the browser URL and optionally honor upstream-compatible browser-launch configuration;
- expose `/version` as the SillyTavern compatibility version, not the GoTavern product version.

Fresh installation is tested from a genuinely empty directory.

---

## 5. Runtime modes

### 5.1 Familiar standalone mode

The normal portable/server layout is:

```text
GoTavern/
├── gotavern
├── start.sh / Start.cmd
├── config.yaml
└── data/
```

`data/` is only the default. `dataRoot` in `config.yaml` and compatible command-line overrides remain authoritative.

### 5.2 SillyTavern-compatible global/custom paths

GoTavern must support the pinned SillyTavern operational model including global mode and explicit config/data-root overrides. This matters for users who ran SillyTavern through npm/global mode, service managers, custom scripts or containers rather than from a stock clone.

Existing reverse-proxy/service configurations should generally need only an executable/path change when their SillyTavern CLI/config behavior is otherwise compatible.

---

## 6. Migrating an existing SillyTavern installation

> **STATUS: `gotavern migrate` IS IMPLEMENTED**, with the limits named at the end of this section.
> This is GoTavern PRODUCT behaviour, not SillyTavern parity: pinned SillyTavern has no `migrate`
> subcommand, so there is no oracle to replay and nothing here is a compatibility claim about Node. What
> is verified is the contract's own consequences: the source is never written, a migrated install
> behaves like one pointed at the source, `--dry-run` writes nothing, a second run refuses by name,
> plugins are reported and never copied, unknown config keys survive byte for byte, symlinks are
> refused, and every documented form parses.

Copy migration is cross-platform and lives in the binary:

```text
gotavern migrate --from /opt/SillyTavern --dest /opt/GoTavern
gotavern migrate --source-config /path/config.yaml --source-data /mnt/st-data --dest /opt/GoTavern
gotavern migrate --source-global --dest /opt/GoTavern
gotavern migrate --from /opt/SillyTavern --dest /opt/GoTavern --dry-run
```

`scripts/migrate-from-sillytavern.sh` remains the transitional shell helper for hosts where the binary
cannot be run yet. It is not executed by any test; the binary is the tested path.

### Typical standalone clone

Typical flow:

```text
1. Download/install GoTavern into a different directory.
2. Stop SillyTavern (Node) or prepare a filesystem snapshot.
3. Run GoTavern migration against the old SillyTavern root.
4. Review migration report, especially server-plugin warnings.
5. Start GoTavern.
6. Verify login, one character, one chat, worlds/presets and extensions.
7. Keep the original source intact until satisfied.
```

### Migration forms

The final migration tool supports explicit inputs such as:

```text
gotavern migrate --from /opt/SillyTavern --dest /opt/GoTavern
gotavern migrate --source-config /path/config.yaml --source-data /mnt/st-data --dest /opt/GoTavern
gotavern migrate --source-global --dest /opt/GoTavern
gotavern migrate --from /opt/SillyTavern --dest /opt/GoTavern --dry-run
```

Exact CLI may evolve before implementation, but the capabilities may not be dropped.

### What migration copies

Migration copies the complete compatibility state, not selected “important” folders:

- `config.yaml` (destination copy);
- complete configured data root;
- `_storage` account state;
- `cookie-secret.txt`;
- all users, cards, chats, worlds, presets, settings, secrets, media, backups/caches/root compatibility state inside the configured data root;
- per-user extensions already inside user data;
- global frontend-extension overlay when present;
- relative certificate/path assets required by the copied configuration when selected by the migration rules.

It does not copy `node_modules`.

### Absolute/out-of-tree data roots

An absolute or external data root is valid input, not a reason to abandon migration.

The migration tool copies the external source data root into a deliberate destination location (unless the user explicitly selects direct-use mode) and updates **only the destination config copy** to point at that destination. The original source config/data are unchanged.

### Source is strictly read-only during copy migration

The migration process may not write, rename, delete, chmod, clean, “upgrade”, lock or create backup files in the source installation.

This safety rule applies to the migration source. It does not mean a subsequently started GoTavern runtime never changes its destination config/data: normal startup must reproduce pinned SillyTavern migration/default-seeding semantics.

### Symlinks

Preflight symlinks. A copied installation must not silently retain links into the old source tree or arbitrary paths. Internal safe links may be preserved when semantics are understood; escaping links must fail or require an explicit policy.

### Node server plugins

If the source has `plugins/`, migration reports them clearly. Arbitrary Node server plugins are not supported and are not counted as successfully migrated functionality. The command prints one line naming each plugin, never copies the
directory, and creates no endpoint for it.

### What `gotavern migrate` actually writes

The destination layout is fixed, because a migration that guessed where a runtime lives would be a way
to write somewhere the user did not name:

| written | from |
| --- | --- |
| `<dest>/config.yaml` | the source config, with **only** its `dataRoot` changed |
| `<dest>/data/` | the complete configured data root, wherever it lived |
| `<dest>/certs/` | `<source>/certs` when it exists |
| `<dest>/public/scripts/extensions/third-party/` | the global extension overlay when it exists |

Nothing else is created. `node_modules`, `plugins/` and the source's own executable are never copied.

The config copy is a **textual** edit of one scalar: unknown keys, ordering, quoting, comments and the
file's line endings all survive, and the data root becomes `./data`. A parse-and-reserialize would
rewrite the file its author wrote, which is why it is not done; the requirement that unknown keys
survive is compared byte-wise in the tests, not by "it parses".

After copying, every written tree is re-read and hashed against its source, so a short read, a skipped
directory or a stray destination file fails the command instead of being reported as success.

### Running it twice

A second migration into a destination that already holds `config.yaml`, `data/`, or (when the source
carries them) `certs/` or the global third-party extension overlay **refuses**, naming what is in the
way. It does not merge and it does not silently overwrite. `--force` moves those existing paths to
`<dest>/.migrate-backup/` first and then reproduces the tree; a second `--force` refuses while that
backup exists, so no forced run quietly discards the previous destination.

### Preflight refusals

Every one of these is a named error with nothing written to either side: no source, more than one
source form, `--source-config` without `--source-data`, no `--dest`, an unknown flag, a source that is
not a directory or has no `config.yaml`, a destination inside the source, a source inside the
destination, a `dataRoot` that is not a simple scalar, an empty `dataRoot`, a `dataRoot` containing
`..`, and any symlink in the copied trees.

### Limits, stated so they are not mistaken for coverage

- **Symlinks are refused, not resolved.** A preserved link would point back into the source tree the
  user is about to delete, and following one would copy data from outside the tree the user named.
  Dereference the links first if that is what you want.
- **A running source is not detected.** The source is never written, but nothing checks that Node
  SillyTavern is stopped; stop it first, or copy from a snapshot.
- **Plugins are reported, never migrated** (hard rule 16).
- **Not a baseline upgrade.** Migration copies bytes; what the pinned baseline changes on first start
  happens after this command, not in it.
- **Verified against the contract, not against Node.** Pinned SillyTavern has no `migrate`, so these
  are contract derivations, except the equivalence test, which boots GoTavern over a pristine copy of
  the source and over the migrated destination and requires the two data trees to match.

---

## 7. Direct-use mode

Advanced users may point GoTavern directly at a compatible SillyTavern config/data root instead of copying it.

Rules:

- never run Node SillyTavern and GoTavern writable against the same data root simultaneously;
- take a backup/snapshot before first use on valuable data;
- expect normal upstream-compatible startup migrations to occur if the pinned SillyTavern baseline would perform them;
- direct-use is not a way to bypass version compatibility: use a data-compatible baseline.

Copy migration is easier to roll back during initial evaluation; direct-use minimizes disk duplication.

### 7.1 The drop-in recipe (the README's primary path since beta.1)

The README leads with this form because it is the shortest working install for a SillyTavern user who already
has a tree. In this direct-use mode, the binary goes alongside the existing configuration and data:

1. stop the Node server (rule 1 above);
2. [verify the archive](#verify-a-manual-download), then extract it to a temporary folder — do NOT extract it over the existing tree in place:
   `Expand-Archive` refuses an existing `LICENSE`/`src/tokenizers/*` without `-Force`, and `-Force` would
   overwrite the user's files;
3. copy TWO things into the existing SillyTavern folder: the binary, and the archive's `src/tokenizers/`
   contents. THIS IS NOT OPTIONAL: a stock SillyTavern `1.19.0` tree ships 9 of the 23 tokenizer files the
   release carries, and a binary-only copy makes `gotavern assets verify` refuse (manifest 23 entries vs 9
   files) while tokenizer routes that need the missing models silently answer an empty result
   (`{"ids":[],"count":0,"chunks":[]}`) instead of failing. The supported layouts are
   `<root>/src/tokenizers`, `<root>/tokenizers` and `<root>/upstream/tokenizers`; the pinned tree's layout is
   the first;
4. before launching the server, run `./gotavern assets verify` (Windows: `.\gotavern.exe assets verify`).
   It must exit 0 and name the tokenizers path it verified. If it fails, fix the copy in step 3 before starting;
   otherwise routes that need the missing files can return empty results.
5. run the binary from that folder (`./gotavern` or `.\gotavern.exe`). It resolves its install root as the
   directory containing the executable, so `config.yaml` and `data/` are the tree's own.

Observed first-start behaviour on a copy of pinned `1.19.0` (Windows/amd64, v0.1.0-beta.1 candidate): the
existing `config.yaml` is read and left byte-identical, pre-existing data is untouched, and the first boot
ADDS the pinned fresh-install scaffold to `data/` (profiles, themes, presets, default user data, seed content
— 203 added files in the measurement, 0 modified, 0 deleted). A restart adds nothing further. The stock config
opens a browser tab; pass `--browserLaunchEnabled false` to suppress it. The measurement record is
[`docs/beta1/install-verification.md`](beta1/install-verification.md). The Windows path was executed
end-to-end; the Linux/macOS path is the same two archive members and is layout-verified by the release gates,
not executed on that host.

To update: replace the binary (and re-copy `src/tokenizers/` if the new archive carries newer data); nothing
else in the tree is replaced. To roll back, stop GoTavern and start Node SillyTavern against the same tree —
the data formats are unchanged.

---

## 8. Updating GoTavern

Re-running the installer against the same installation directory is the simple update path.

An update may replace:

- GoTavern executable;
- GoTavern-owned launcher/documentation files.

It must preserve:

- `config.yaml` as user runtime state (except subsequent normal startup migrations made by the new pinned baseline itself);
- configured data root;
- per-user/global extension repositories;
- certificates;
- logs/backups;
- custom proxy/service configuration.

Before publishing a release that bumps the SillyTavern baseline, migration/startup differential tests must establish what the upstream version itself changes on first start.

---

## 9. Rollback to SillyTavern

The account ZIP downloaded from the UI covers one user's directory, not the installation. It can omit secret files and does not include other accounts, root-level account storage or the cookie secret. For a complete installation backup, stop the server and snapshot the actual configuration YAML, the **entire configured data root** (even if it lives outside the install directory), and any installation-level extensions or custom assets you need. See [Migrating an existing SillyTavern installation](#6-migrating-an-existing-sillytavern-installation) for the file layout and migration limits.

For rollback on a fresh host without network access, have a matching SillyTavern installation ready there, including a compatible Node.js runtime and its installed dependencies. A data backup alone cannot supply that runtime.

Because GoTavern deliberately retains SillyTavern data formats, rollback to an equivalent data-compatible SillyTavern baseline is process-level rather than converter-level:

1. stop GoTavern;
2. back up GoTavern's current config/data;
3. start the matching SillyTavern release against that compatible data, or copy it to a fresh matching SillyTavern runtime;
4. verify authentication, one character/chat and representative presets/world info.

Do not promise safe arbitrary downgrade across upstream migrations that SillyTavern itself does not support.

---

## 10. Docker

The published image targets **Linux amd64**. On an ARM host, use a matching native archive.
For Beta 2, use the explicit image tag once it appears in the
[package registry](https://github.com/cocokoishi/GoTavern/pkgs/container/gotavern).

```sh
docker run -d --name gotavern --restart unless-stopped \
  --publish 127.0.0.1:8000:8000 \
  --add-host host.docker.internal:host-gateway \
  --mount type=volume,src=gotavern-data,dst=/data \
  ghcr.io/cocokoishi/gotavern:v0.1.0-beta.2
curl -fsS http://127.0.0.1:8000/version
```

Open [the web UI](http://127.0.0.1:8000/) on the Docker host. A healthy container can still
refuse the host with HTTP 403. On Linux the [host gateway mapping](https://docs.docker.com/reference/cli/docker/container/run/#add-host)
lets the original `whitelistDockerHosts` check resolve the default bridge. On a custom network,
inspect the actual source address and the allowlist in `/data/config.yaml` before restarting.
The example uses a [loopback port binding](https://docs.docker.com/engine/network/port-publishing/).
Keep access controls in place. For a reverse proxy, allow large imports, preserve cookies and
forward trusted request headers, and turn off response buffering for generation streams.

The non-root server stores configuration in `/data/config.yaml` and user files in `/data/data/`.
Stop the container, back up the volume and record the image tag before updating. Remove the stopped
container with `docker rm gotavern`, then run the new version with the same mount. To roll back,
repeat with the previous tag. Replacing the image preserves changes users made since the switch.
Back up and mount `/app/public/scripts/extensions/third-party` separately for global extensions.
The image has no system Git, so install Git-based extensions on the host first.

For a local build, run `docker compose up -d --build` in this repository. The
[Compose file](../docker-compose.yml) uses a project-scoped named volume. Keep the same project
name on updates. `docker compose down -v` would delete that volume.

---

## 11. Release acceptance checklist

A native release is not ready merely because cross-compilation succeeded. CI must install/use artifacts as a user would and verify the items below. EACH LINE NOW STATES ITS EVIDENCE, because a checklist whose items are asserted by nothing is how the installer shipped for months without installing tokenizers/ -- and without ever being executed at all.

| # | item | evidence |
|---|---|---|
| 1 | archive extracts and executable starts | GATED -- release-qualification.yml asserts contents and modes, then boots the extracted binary and requires /version; and the PUBLISHED archive -- a different artefact from the one that job builds -- is downloaded, extracted and booted by `.github/workflows/release-install-smoke.yml` (run 40072470162) |
| 2 | installer latest/version-pinned download path works | GATED for BOTH installers against a MIRROR -- `scripts/qualify-install.sh` (`install.sh`) and `scripts/qualify-install.sh --powershell` (`install.ps1` under `pwsh`) install through a loopback mirror in both the latest and the version-pinned form, and require the MIRROR to have served the requests -- and GATED OVER THE REAL NETWORK for BOTH installers. `release-install-smoke.yml`'s linux job runs `install.sh --dir <scratch> --version <tag>` against `https://github.com/<repo>/releases/download/<tag>/...` (checksum parse, installed-binary version, boot, `/version`, real tokenizer ids), and its windows job does the same with `install.ps1 -Version <tag> -InstallDir <scratch>` **under Windows PowerShell 5.1** -- the default shell on Windows 10/11 -- then boots the installed `gotavern.exe`, requires `/version` and requires real tokenizer `ids` from `src/tokenizers`. That job is also the executable regression for the Windows PowerShell 5.1 download stall: with the progress bar enabled, the ~60 MB arm64 archive wrote no bytes in over five minutes on this project's Windows host, while the fixed installer completed the whole install in 13.9 s (the manual measurement is repeated in `install.ps1`'s comment; `scripts/test-install-ps1.ps1` asserts the preference is set before the first download) |
| 3 | checksum verification rejects tampering | GATED for BOTH installers -- a tampered archive must ABORT, name the mismatch, and install nothing, under `install.sh` and under `install.ps1` |
| 4 | re-install preserves an existing runtime fixture | GATED for BOTH installers -- a second install over the same prefix must preserve a user file and config.yaml byte for byte, and `assets verify` must still pass after an upgrade, under `install.sh` and under `install.ps1` | an upgrade |
| 5 | fresh empty runtime seeds the same pinned defaults as Node | GATED -- tests/oracle/sillytavern-1.19.0-fresh-start.json |
| 6 | migrated standalone fixture boots | GATED -- `TestMigratedInstallIsEquivalentToPointingAtTheSource` runs `gotavern migrate --from` into a temp destination, then boots BOTH the destination and a pristine copy of the source root through the real startup chain and requires the two data trees to match (path, kind, size, SHA-256, five declared exclusions); `TestDocumentedForms` covers all four documented forms and `TestSourceIsNeverModified` requires the source byte-identical afterwards |
| 7 | custom/absolute data-root migration boots | GATED -- the same test's absolute branch migrates a source whose `dataRoot` is an out-of-tree absolute path, requires `<dest>/data` to hold the copy and `<dest>/config.yaml` to be the source bytes with only that one scalar rewritten (`TestConfigKeepsUnknownKeysAndChangesOnlyDataRoot`), and boots it |
| 8 | login and representative chat work | PARTIAL -- the browser differential covers login and the DOM; generation has provider-wire plus browser evidence for the CUSTOM source only |
| 9 | semantic/provider-wire suite passes | GATED -- the provider-wire, backend, SD and provider fixtures replayed in go test ./... |
| 10 | pinned Tavern Helper deep workflow passes | PARTIAL -- tests/browser/extension-tavern-helper-comparison.json is committed and gated: 21 rows equal on a release-faithful install, one known difference (/thumbnail, the Jimp boundary) |
| 11 | supported LittleWhiteBox standard-API workflow passes | PARTIAL -- tests/browser/extension-littlewhitebox-comparison.json: 452 rows equal, same single known difference; the drive exercises load/discover/storage, not the full feature set |
| 12 | Docker image passes the same smoke path AND is publishable | GATED -- `docker.yml` builds the image, runs `assets verify` inside it and smokes a pinned route; a version `v*` tag then pushes `ghcr.io/<repo>:<tag>` and `:latest`, PULLS THE PUSHED REFERENCE BACK (after removing the local image) and re-runs `assets verify` inside the pulled copy, and no step may claim an image exists unless that verification succeeded. The publish path itself was executed by `workflow_dispatch` with a temporary tag (`ghcr.io/cocokoishi/gotavern:dispatch-lane-release-pipeline`, digest `sha256:756eee538da85afa40cd2daa123973486ec5e71a38dee3be270238a60aa90091`, run 39907882256) which never moves `:latest`. Still an IMAGE, not the archive a user downloads |
| 13 | resource benchmark is recorded | **RECORDED, NOT A GATE** -- `.github/workflows/smoke-metrics.yml` (weekly + dispatch, never on push) builds the release binary and records cold start, warm restart, `/version` and `/` latency samples, seeded file count/bytes, RSS and install footprint into a `smoke-metrics` artefact carrying the runner image identity. Only a 60 s cold-start ceiling is asserted: a slower start is a hang, not a busy runner, and every other number is reported rather than asserted because it moves with the host. Two runs on one commit: cold 177/184 ms, warm 26 ms, `/version` median 0.71/0.75 ms, seed 203 files. The noisy numbers (warm RSS +23%, `GET /` median +15.7% across two runner image builds) are named as noisy in the record instead of being asserted. |
| 14 | Windows installer behaviours: replacing a RUNNING `gotavern.exe`, path separators, registry/shortcuts, `cmd.exe` | GATED -- `release-qualification.yml`'s `qualify-windows-amd64` job runs `scripts/qualify-install-windows.ps1` on `windows-latest` and asserts, over a server IT STARTED: the installer REFUSES to replace a running `gotavern.exe` with a non-zero exit naming both the replacement step and the running case, the server still alive, the exe byte-identical, no `.gotavern.new.*` staging file left and `/version` still answering; then, after the server is stopped, the update DOES replace the binary (`older -> newer`, through the mirror's `latest` form) and `assets verify` passes after it; the install path is a real `\`-separated Windows path; the Uninstall registry key and the Start Menu Programs folder are UNCHANGED (the negative claim, measured); and `Start.cmd` is launched through `cmd /c` and must report the installed version, which exercises its `cd /d "%~dp0"` and `"%~dp0gotavern.exe" %*`. Run 39907640873: 20 assertions, all `ok:` |

Assertion-mutation evidence, recorded so a reader can tell a gate from a claim: run 39908014487 inverted the
running-`gotavern.exe` assertion (it required the installer to SUCCEED over a running server instead of to
refuse, and the job failed with `FAIL: MUTATION: expected the installer to REPLACE a running gotavern.exe
(exit 0) and it refused (exit 1)`), and run 39908260013 broke the Docker pull-back verification (it pulled a
reference that does not exist and the job failed with `manifest unknown`). That second run also exposed a real
defect in this workflow rather than in the product: its summary printed `published: ...` on a run whose
verification had failed, because it asked whether a push happened and not whether the verification passed. A
push with no successful verification is now reported as `PUSHED BUT NOT VERIFIED` and fails the job
(run 39908470507 shows the corrected report under the same mutation).

| 15 | CROSS-BASELINE update and rollback: an older release updated to a newer one, then rolled back, with user state surviving | GATED -- `release-qualification.yml`'s `qualify-upgrade-rollback` job builds TWO archives from TWO DIFFERENT COMMITS (the pinned baseline `d00d99b`, 189 commits behind, and the candidate) and `scripts/qualify-upgrade-rollback.sh` drives the REAL `install.sh` against a loopback mirror: it installs the older release and asserts the version, `assets verify` from the prefix and that the installed binary and `tokenizers/` are byte-identical to the older archive's own manifest; seeds runtime state (config.yaml carrying a key GoTavern does not know, user settings, a card, a chat, an extension, a cert) and boots it; updates to the newer release and asserts the version MOVED, the binary changed and every runtime file survived byte for byte; boots it and WRITES NEW STATE WITH THE NEWER RELEASE; rolls back and asserts the binary is byte-identical to the older archive's, `assets verify` passes and the rolled-back `tokenizers/` matches the older manifest; then asserts the newer release's state survived and BOOTS THE OLDER RELEASE OVER IT, requiring it to start, answer `/version` and change nothing except the pinned timestamped settings backup. Run 39997932741, all `ok:`; the rollback assertion was proved live by a mutation that made the rollback install the newer release (run 39998226861 failed with `FAIL: after the rollback the installed binary reports upg-newer-... , expected the older tag upg-older-...`). MEASURED LIMIT of this pair: the vendored asset trees are identical across those two commits, so the update moves the binary and BUILD-INFO but not the embedded assets; the job prints that measurement rather than implying otherwise, and the `baseline_ref` dispatch input overrides the baseline once an older RELEASE tag exists |

Only then is the release suitable for ordinary deployment.
