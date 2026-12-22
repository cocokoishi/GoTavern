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
    go test -count=1 -v -run '^Test(CorsProxy(StockBrotliResponses|CorruptBrotliClosesSource)|StockProviderResponseCodings|StockProviderCodingFields|StockProviderGzipResponses|GzipPreservesTransportAndIntegrityFailures|CompressedBodyErrorsAndBodylessReplies|CloseInterruptsFirstCompressedRead)$' ./internal/server ./internal/outbound
}
if check >"$scratch/red" 2>&1; then
    echo 'Forwarding encoded bytes without decoding must fail.'
    exit 1
fi
if ! grep -F -- '--- FAIL: TestStockProviderResponseCodings/json-br' "$scratch/red" ||
   ! grep -F -- '--- FAIL: TestCorsProxyStockBrotliResponses/GET-200' "$scratch/red" ||
   ! grep -F 'client got 200 (' "$scratch/red" ||
   ! grep -F -- '--- FAIL: TestCorsProxyStockBrotliResponses/POST-201' "$scratch/red"; then
    cat "$scratch/red"
    exit 1
fi
cp "$scratch/original.go" "$target"
git diff --exit-code -- "$target"
# Independently drop the first byte of the raw stream. The same input
# reached the real custom endpoint and CORS proxy on stock.
sed -i 's/return flate.NewReader(input), nil/_, _ = input.Discard(1); return flate.NewReader(input), nil/' "$target"
if go test -count=1 -v -run '^TestStockProviderResponseCodings$' ./internal/outbound >"$scratch/red" 2>&1; then
    echo 'Discarding raw DEFLATE input must fail.'
    exit 1
fi
grep -F -- '--- FAIL: TestStockProviderResponseCodings/json-raw' "$scratch/red"
grep -F -- '--- FAIL: TestStockProviderResponseCodings/proxy-raw' "$scratch/red"
grep -F -- '--- PASS: TestStockProviderResponseCodings/json-deflate' "$scratch/red"
cp "$scratch/original.go" "$target"
git diff --exit-code -- "$target"
# Seeing only the first coding field must fail on the two multi-line
# cases. The equivalent comma-separated field stays a positive control.
sed -i 's/strings.Join(reply.Header.Values("Content-Encoding"), ", ")/reply.Header.Get("Content-Encoding")/' "$target"
if go test -count=1 -v -run '^TestStockProviderCodingFields$' ./internal/outbound >"$scratch/red" 2>&1; then
    echo 'Reading only the first coding field must fail.'
    exit 1
fi
for name in proxy-repeated json-repeated; do
    grep -F -- "--- FAIL: TestStockProviderCodingFields/$name (" "$scratch/red"
done
grep -F -- '--- PASS: TestStockProviderCodingFields/proxy-list (' "$scratch/red"
cp "$scratch/original.go" "$target"
git diff --exit-code -- "$target"
# A clean HTTP end and a broken transfer can produce the same gzip error.
# Exercise each side of that distinction, then the separate member boundary.
target=internal/outbound/gzip.go
cp "$target" "$scratch/original.go"
refuse_gzip_change() {
    local mutation="$1" assertion="$2"
    sed -i "$mutation" "$target"
    if cmp -s "$target" "$scratch/original.go"; then
        echo "Mutation did not reach $assertion"; exit 1
    fi
    if go test -count=1 -v -run '^Test(StockProviderGzipResponses|GzipPreservesTransportAndIntegrityFailures)$' ./internal/outbound >"$scratch/red" 2>&1; then
        echo "Expected $assertion to fail"; exit 1
    fi
    grep -F -- "--- FAIL: $assertion (" "$scratch/red" || { cat "$scratch/red"; exit 1; }
    grep -F -- '--- PASS: TestGzipPreservesTransportAndIntegrityFailures/bad-crc (' "$scratch/red"
    cp "$scratch/original.go" "$target"
    git diff --exit-code -- "$target"
}
refuse_gzip_change 's/err == io.ErrUnexpectedEOF && g.source.eof/false/g' 'TestStockProviderGzipResponses/json-no-trailer'
refuse_gzip_change 's/err == io.ErrUnexpectedEOF && g.source.eof/err == io.ErrUnexpectedEOF/g' 'TestGzipPreservesTransportAndIntegrityFailures/http-short'
refuse_gzip_change 's/if first\[0\] == 0 {/if first[0] == 1 {/' 'TestStockProviderGzipResponses/json-padded'
check | tee "$scratch/green"
for test in StockProviderResponseCodings StockProviderCodingFields StockProviderGzipResponses GzipPreservesTransportAndIntegrityFailures CloseInterruptsFirstCompressedRead CompressedBodyErrorsAndBodylessReplies; do
    grep -F -- "--- PASS: Test$test (" "$scratch/green"
done
grep -F -- '--- PASS: TestCorsProxyStockBrotliResponses/GET-200' "$scratch/green"
grep -F -- '--- PASS: TestCorsProxyStockBrotliResponses/POST-201' "$scratch/green"
grep -F -- '--- PASS: TestCorsProxyCorruptBrotliClosesSource' "$scratch/green"
test "$(grep -cF -- '--- PASS: TestStockProviderCodingFields/' "$scratch/green")" = 8
test "$(grep -cF -- '--- PASS: TestStockProviderGzipResponses/' "$scratch/green")" = 8
test "$(grep -cF -- '--- PASS: TestGzipPreservesTransportAndIntegrityFailures/' "$scratch/green")" = 5
