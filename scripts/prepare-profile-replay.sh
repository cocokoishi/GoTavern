#!/usr/bin/env bash
# The paired upload and settings probes start Go helpers inside a network
# namespace. A fresh module cache must work on either SillyTavern pin.
set -euo pipefail
go mod download
go mod verify
# Warm the same build cache the probes use. Prove the helpers compile
# without egress before the first stock server is started.
bash scripts/run-loopback-only.sh env GOPROXY=off go build -mod=readonly \
    ./tools/image-metadata-roundtrip ./tools/settings-save-roundtrip
git diff --exit-code -- go.mod go.sum
