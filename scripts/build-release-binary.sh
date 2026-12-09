#!/usr/bin/env bash
# Build from a clean, depth-one, tag-free view of the exact commit. Go's
# embedded module version otherwise changes when the release tag is added.
set -euo pipefail

if [[ $# -ne 2 || ! "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][a-z0-9]+)*$ ]]; then
    echo 'usage: build-release-binary.sh vVERSION OUTPUT' >&2
    exit 2
fi
version=$1
output=$2
root=$(git rev-parse --show-toplevel)
sha=$(git -C "$root" rev-parse HEAD)
if [[ -n "$(git -C "$root" status --porcelain --untracked-files=no)" ]]; then
    echo 'refusing a release build with tracked source modifications' >&2
    exit 1
fi
mkdir -p -- "$(dirname -- "$output")"
output="$(cd -- "$(dirname -- "$output")" && pwd -P)/$(basename -- "$output")"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

git init -q "$work/tree"
# An explicit local upload-pack fetch honors --depth without remotes/tags.
# No checkout, branches, tags, or history in the caller are mutated.
git -C "$work/tree" fetch --quiet --no-tags --depth=1 "$root" "$sha"
git -C "$work/tree" checkout --quiet --detach FETCH_HEAD
if [[ "$(git -C "$work/tree" rev-parse HEAD)" != "$sha" ||
      "$(git -C "$work/tree" rev-list --count HEAD)" != 1 ||
      -n "$(git -C "$work/tree" tag --list)" ]]; then
    echo 'expected the exact candidate in a single-commit checkout without tags' >&2
    exit 1
fi
(
    cd -- "$work/tree"
    # Keep built-in VCS provenance: do not use -buildvcs=false.
    # Go's user defaults must not change release bytes at the same target.
    export GOENV=off GOTOOLCHAIN=local GOFLAGS= CGO_ENABLED=0
    export GOAMD64=v1 GOARM64=v8.0
    go build -mod=readonly -pgo=off -trimpath -buildvcs=true \
        -ldflags="-s -w -X main.version=${version}" -o "$work/binary" ./cmd/gotavern
    metadata=$(go version -m "$work/binary")
    grep -Fqx $'\tbuild\tvcs.revision='"$sha" <<< "$metadata"
    grep -Fqx $'\tbuild\tvcs.modified=false' <<< "$metadata"
    mv -- "$work/binary" "$output"
)
