#!/bin/sh
# GoTavern release installer.
# Downloads a prebuilt GitHub Release asset. It never installs Go/Node or compiles source.

set -eu

REPO="cocokoishi/GoTavern"
VERSION="latest"
# THE DEFAULT IS THE DIRECTORY THE INSTALLER WAS RUN FROM, and it is deliberately NOT $HOME/GoTavern.
#
# The documented flow is `mkdir GoTavern && cd GoTavern` and then the piped installer, so the directory the
# user is standing in is the one they expect GoTavern in. It is also NOT the script's own location: the
# documented command pipes the script into `sh`, which has no meaningful script directory at all, and a user
# who saved it somewhere and ran it from a target folder means that target folder. `--dir` still overrides it.
INSTALL_DIR=$(pwd -P)

usage() {
    cat <<'EOF'
Usage: install.sh [--dir PATH] [--version TAG]

Options:
  --dir PATH      Installation/runtime directory (default: the current directory)
  --version TAG   GitHub release tag to install (default: latest stable release)
  -h, --help      Show this help

The installer replaces only immutable GoTavern release files. It does not delete or
replace config.yaml, data/, extensions, certificates, or other runtime state.
An existing non-GoTavern start.sh is preserved.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --dir)
            [ "$#" -ge 2 ] || { echo "error: --dir requires a path" >&2; exit 2; }
            INSTALL_DIR=$2
            shift 2
            ;;
        --version)
            [ "$#" -ge 2 ] || { echo "error: --version requires a release tag" >&2; exit 2; }
            VERSION=$2
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "error: unknown argument: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

# NORMALISE THE INSTALL DIRECTORY: the default or an empty `--dir ''` means the current directory, a
# relative `--dir ./servers/tavern` means relative to where this was run, and an absolute path is already
# final. A relative path is resolved HERE, before anything changes directory.
case "$INSTALL_DIR" in
    "") INSTALL_DIR=$(pwd -P) ;;
    /*) ;;
    *)  INSTALL_DIR="$(pwd -P)/${INSTALL_DIR}" ;;
esac

OS_RAW=$(uname -s 2>/dev/null || true)
case "$OS_RAW" in
    Linux)  OS=linux ;;
    Darwin) OS=darwin ;;
    *)
        echo "error: unsupported operating system: ${OS_RAW:-unknown}" >&2
        echo "Download a supported release archive manually from GitHub Releases." >&2
        exit 1
        ;;
esac

ARCH_RAW=$(uname -m 2>/dev/null || true)
case "$ARCH_RAW" in
    x86_64|amd64) ARCH=amd64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    *)
        echo "error: unsupported architecture: ${ARCH_RAW:-unknown}" >&2
        echo "Download a supported release archive manually from GitHub Releases." >&2
        exit 1
        ;;
esac

ASSET="gotavern-${OS}-${ARCH}.tar.gz"
if [ "$VERSION" = "latest" ]; then
    DEFAULT_BASE_URL="https://github.com/${REPO}/releases/latest/download"
    RELEASE_LABEL="latest stable"
else
    DEFAULT_BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
    RELEASE_LABEL=$VERSION
fi

# MIRROR / AIR-GAPPED INSTALL (docs/INSTALLATION.md section 3.1). When
# GOTAVERN_RELEASES_BASE_URL is set it REPLACES the computed base URL for BOTH forms above, so a
# mirror must serve `<base>/latest/download/` and `<base>/<tag>/` with the canonical asset names and a
# `checksums.txt` in sha256sum format. Checksum verification below stays mandatory and unconditional:
# a mirror is a different source for the same bytes, never a weaker check. When the variable is unset
# every URL and flag in this script is exactly what it was before the seam existed, `--https-only`
# included.
MIRROR_BASE_URL=${GOTAVERN_RELEASES_BASE_URL:-}
if [ -n "$MIRROR_BASE_URL" ]; then
    # THE VARIABLE IS THE RELEASES ROOT, NOT THE FINAL BASE URL.
    #
    # The first version assigned BASE_URL=${MIRROR_BASE_URL%/} directly, which dropped the
    # `/latest/download` or `/<tag>` segment and asked a mirror for `<root>/checksums.txt` while the
    # documented layout (and every real mirror) serves `<root>/<tag>/checksums.txt`. Nothing had ever
    # executed the seam, so nothing caught it; the qualification job did, on its first run, with
    # "no usable GoTavern qual-a release metadata was found".
    if [ "$VERSION" = "latest" ]; then
        BASE_URL="${MIRROR_BASE_URL%/}/latest/download"
    else
        BASE_URL="${MIRROR_BASE_URL%/}/$VERSION"
    fi
else
    BASE_URL=$DEFAULT_BASE_URL
fi

if command -v curl >/dev/null 2>&1; then
    download() {
        curl -fL --retry 2 --connect-timeout 15 -o "$2" "$1"
    }
elif command -v wget >/dev/null 2>&1; then
    if [ -n "$MIRROR_BASE_URL" ]; then
        # A loopback or intranet mirror is a legitimate plain-http target, so --https-only is dropped
        # ONLY for a mirror. curl has never enforced a scheme here, so its branch is unchanged for both.
        download() {
            wget -q -O "$2" "$1"
        }
    else
        download() {
            wget -q --https-only -O "$2" "$1"
        }
    fi
else
    echo "error: curl or wget is required to download a GoTavern release." >&2
    exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
    sha256_file() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
    sha256_file() { shasum -a 256 "$1" | awk '{print $1}'; }
else
    echo "error: sha256sum or shasum is required for release verification." >&2
    exit 1
fi

TMP_ROOT=$(mktemp -d 2>/dev/null || mktemp -d -t gotavern-install)
NEW_BINARY=
TOKENIZERS_NEW=
TOKENIZERS_OLD=
TOKENIZERS_TARGET=
tokenizer_swap_started=0

path_exists() { [ -e "$1" ] || [ -L "$1" ]; }

cleanup() {
    if [ "$tokenizer_swap_started" -eq 1 ]; then
        if path_exists "$NEW_BINARY"; then
            # A staged executable still exists, so it did not replace the old
            # one. Undo tokenizer activation; keep any backup we cannot restore.
            if ! path_exists "$TOKENIZERS_NEW" && path_exists "$TOKENIZERS_TARGET"; then
                if ! mv "$TOKENIZERS_TARGET" "$TOKENIZERS_NEW"; then
                    printf 'error: could not move the incomplete install aside: %s\n' "$TOKENIZERS_TARGET" >&2
                fi
            fi
            if path_exists "$TOKENIZERS_OLD"; then
                if path_exists "$TOKENIZERS_TARGET" || ! mv "$TOKENIZERS_OLD" "$TOKENIZERS_TARGET"; then
                    printf 'error: previous tokenizers are still backed up at %s\n' "$TOKENIZERS_OLD" >&2
                fi
            fi
        else
            # With both paths on the same filesystem, the staged binary vanishes
            # only after the rename commits. The installed model tree is complete.
            rm -rf "$TOKENIZERS_OLD" || true
        fi
    fi
    if [ -n "$NEW_BINARY" ]; then rm -f "$NEW_BINARY" || true; fi
    if [ -n "$TOKENIZERS_NEW" ]; then rm -rf "$TOKENIZERS_NEW" || true; fi
    rm -rf "$TMP_ROOT" || true
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

ARCHIVE="$TMP_ROOT/$ASSET"
CHECKSUMS="$TMP_ROOT/checksums.txt"
EXTRACTED="$TMP_ROOT/extracted"
mkdir -p "$EXTRACTED"

echo "GoTavern installer"
echo "  release: $RELEASE_LABEL"
echo "  target:  $OS/$ARCH"
echo "  dir:     $INSTALL_DIR"
echo

echo "Downloading checksums..."
if ! download "$BASE_URL/checksums.txt" "$CHECKSUMS"; then
    echo >&2
    echo "error: no usable GoTavern $RELEASE_LABEL release metadata was found." >&2
    echo "The project may not have published its first prebuilt release yet, or the tag is invalid." >&2
    echo "This installer will not fall back to compiling source." >&2
    exit 1
fi

echo "Downloading $ASSET..."
if ! download "$BASE_URL/$ASSET" "$ARCHIVE"; then
    echo >&2
    echo "error: release asset $ASSET is unavailable for $RELEASE_LABEL." >&2
    echo "This installer will not fall back to compiling source." >&2
    exit 1
fi

EXPECTED=$(awk -v asset="$ASSET" '$2 == asset || $2 == "*" asset { print $1; exit }' "$CHECKSUMS")
if [ -z "$EXPECTED" ]; then
    echo "error: checksums.txt does not contain an entry for $ASSET" >&2
    exit 1
fi
ACTUAL=$(sha256_file "$ARCHIVE")
if [ "$ACTUAL" != "$EXPECTED" ]; then
    echo "error: SHA-256 verification failed for $ASSET" >&2
    echo "expected: $EXPECTED" >&2
    echo "actual:   $ACTUAL" >&2
    exit 1
fi

echo "Checksum verified."

tar -xzf "$ARCHIVE" -C "$EXTRACTED"
if [ ! -f "$EXTRACTED/gotavern" ]; then
    echo "error: release archive is missing the expected gotavern executable at archive root" >&2
    exit 1
fi
# src/tokenizers/ is REQUIRED, not optional. cmd/gotavern reads it from <InstallRoot>/src/tokenizers and
# `gotavern assets verify` hashes that directory on disk against the embedded manifest; with it absent the
# tokenizer routes take the pinned FALLBACK path (ids [], chunks null, counts about 25% high) while still
# answering. This installer used to omit the tree entirely, so the one-line install produced a runtime whose
# own `assets verify` failed. Failing HERE is deliberate: an archive that lacks it is not installable.
#
# THE PATH IS src/tokenizers BECAUSE THAT IS THE PINNED LAYOUT. Upstream reads these files server-side by a
# relative path (`new SentencePieceTokenizer('src/tokenizers/llama.model')`,
# src/endpoints/tokenizers.js:251-254), so the release mirrors that layout and the runtime prefers it. An
# installation made by release v0.1.0-alpha.1 has them at tokenizers/ instead; the runtime still falls back to
# that path, so this installer does not need to migrate an existing tree -- it installs the new location and
# leaves the old directory alone.
if [ ! -d "$EXTRACTED/src/tokenizers" ]; then
    echo "error: release archive does not contain src/tokenizers/." >&2
    echo "GoTavern needs that directory beside the binary; without it tokenizer counts silently fall back." >&2
    exit 1
fi

# Stage BOTH parts of the payload before changing the installed executable
# or tokenizer tree. A short write (e.g. a full disk during tokenizer copy)
# must leave the old installation runnable. Each staging path shares the
# filesystem and parent of the corresponding target.
mkdir -p "$INSTALL_DIR/src"
staged_binary="$INSTALL_DIR/.gotavern.new.$$"
staged_tokenizers="$INSTALL_DIR/src/.tokenizers.new.$$"
staged_backup="$INSTALL_DIR/src/.tokenizers.old.$$"
TOKENIZERS_TARGET="$INSTALL_DIR/src/tokenizers"
BINARY_TARGET="$INSTALL_DIR/gotavern"
if [ -d "$BINARY_TARGET" ]; then
    printf 'error: binary install target is a directory: %s\n' "$BINARY_TARGET" >&2
    exit 1
fi
for staging_path in "$staged_binary" "$staged_tokenizers" "$staged_backup"; do
    if path_exists "$staging_path"; then
        printf 'error: installation staging path already exists: %s\n' "$staging_path" >&2
        exit 1
    fi
done
if path_exists "$TOKENIZERS_TARGET" && [ ! -d "$TOKENIZERS_TARGET" ]; then
    printf 'error: tokenizer install target is not a directory: %s\n' "$TOKENIZERS_TARGET" >&2
    exit 1
fi
NEW_BINARY="$staged_binary"
TOKENIZERS_NEW="$staged_tokenizers"
TOKENIZERS_OLD="$staged_backup"
cp "$EXTRACTED/gotavern" "$NEW_BINARY"
chmod 0755 "$NEW_BINARY"
cp -R "$EXTRACTED/src/tokenizers" "$TOKENIZERS_NEW"

tokenizer_swap_started=1
if [ -d "$TOKENIZERS_TARGET" ]; then
    mv "$TOKENIZERS_TARGET" "$TOKENIZERS_OLD"
fi
mv "$TOKENIZERS_NEW" "$TOKENIZERS_TARGET"
# Commit the payload by renaming the executable last. If the rename fails,
# the EXIT trap restores the previous tokenizer tree and removes staging.
mv -f "$NEW_BINARY" "$BINARY_TARGET"

# A live SillyTavern checkout already has a start.sh. Preserve it, and any
# user launcher or symlink in either slot, so Node remains an easy rollback.
cat > "$TMP_ROOT/gotavern-launcher.sh" <<'EOF'
#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
cd "$SCRIPT_DIR"
exec "$SCRIPT_DIR/gotavern" "$@"
EOF
can_install_launcher() {
    [ ! -L "$1" ] || return 1
    [ -e "$1" ] || return 0
    [ -f "$1" ] || return 1
    # Match the launcher generated by previous installers or shipped in this
    # archive. Do not infer that a similarly named file belongs to GoTavern.
    cmp -s "$1" "$TMP_ROOT/gotavern-launcher.sh" || {
        [ -f "$EXTRACTED/start.sh" ] && cmp -s "$1" "$EXTRACTED/start.sh"
    }
}

START_PATH="$INSTALL_DIR/gotavern"
for name in start.sh start-gotavern.sh; do
    if can_install_launcher "$INSTALL_DIR/$name"; then
        NEW_LAUNCHER="$INSTALL_DIR/.gotavern-launcher.new.$$"
        cp "$TMP_ROOT/gotavern-launcher.sh" "$NEW_LAUNCHER"
        chmod 0755 "$NEW_LAUNCHER"
        mv -f "$NEW_LAUNCHER" "$INSTALL_DIR/$name"
        START_PATH="$INSTALL_DIR/$name"
        break
    fi
done

# Copy optional immutable notices from the release without touching runtime state.
for name in LICENSE THIRD_PARTY_NOTICES.txt BUILD-INFO.txt; do
    if [ -f "$EXTRACTED/$name" ]; then
        cp "$EXTRACTED/$name" "$INSTALL_DIR/$name"
    fi
done

# THE SUMMARY NAMES THE THREE THINGS A USER NEEDS: what was installed, WHERE it went, and how to start it.
# The directory is printed as an absolute path, because the default is the caller's working directory and
# "installed successfully" without a location leaves the user hunting for it.
echo
echo "GoTavern $RELEASE_LABEL installed successfully."
echo
echo "Install directory:"
echo "$INSTALL_DIR"
echo
echo "Start GoTavern with:"
echo "$START_PATH"
echo
# RUNTIME STATE IS NAMED, NOT SUMMARISED. "Existing runtime state was preserved" makes a reader check the
# installer's code to learn what that means; naming what was found is the answer.
PRESERVED=""
if [ -e "$INSTALL_DIR/config.yaml" ]; then PRESERVED="config.yaml"; fi
if [ -d "$INSTALL_DIR/data" ]; then
    if [ -n "$PRESERVED" ]; then PRESERVED="$PRESERVED and data/"; else PRESERVED="data/"; fi
fi
if [ -n "$PRESERVED" ]; then
    echo "Existing $PRESERVED preserved."
else
    echo "No runtime state exists yet. The first server start will initialize the pinned SillyTavern-compatible defaults."
fi