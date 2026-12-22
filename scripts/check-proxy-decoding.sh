#!/usr/bin/env bash
# Negative control for the proxy's actual response bytes. Isolate writes from
# the checkout that built the binary for the subsequent stock-tree handoff.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)
git worktree add --quiet --detach "$scratch/tree" HEAD
cleanup() {
    cd "$repo"
    git worktree remove --force "$scratch/tree"
    rm -f -- "$scratch/original.go" "$scratch/red" "$scratch/green"
    rmdir "$scratch"
}
trap cleanup EXIT
cd "$scratch/tree"
target=internal/outbound/decoding.go
cp "$target" "$scratch/original.go"
sed -i 's/return brotli.NewReader(b.source), nil/return b.source, nil/; /"github.com\/andybalholm\/brotli"/d' "$target"
check() {
    go test -count=1 -v -run '^TestCorsProxy(StockBrotliResponses|CorruptBrotliClosesSource)$' ./internal/server
}
if check >"$scratch/red" 2>&1; then
    echo 'Forwarding encoded bytes without decoding must fail.'
    exit 1
fi
if ! grep -F -- '--- FAIL: TestCorsProxyStockBrotliResponses/GET-200' "$scratch/red" ||
   ! grep -F 'client got 200 (' "$scratch/red" ||
   ! grep -F -- '--- FAIL: TestCorsProxyStockBrotliResponses/POST-201' "$scratch/red"; then
    cat "$scratch/red"
    exit 1
fi
cp "$scratch/original.go" "$target"
git diff --exit-code -- "$target"
check | tee "$scratch/green"
grep -F -- '--- PASS: TestCorsProxyStockBrotliResponses/GET-200' "$scratch/green"
grep -F -- '--- PASS: TestCorsProxyStockBrotliResponses/POST-201' "$scratch/green"
grep -F -- '--- PASS: TestCorsProxyCorruptBrotliClosesSource' "$scratch/green"
