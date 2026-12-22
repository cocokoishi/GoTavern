#!/usr/bin/env bash
# Compare the same committed handler, with and without its immutable gzip and
# Brotli variants. Only the control test binary sees the extra init function.
set -euo pipefail
out=${1:?expected a new output file}
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)
git worktree add --quiet --detach "$scratch/arm" HEAD
cleanup() {
    cd "$repo"
    git worktree remove --force "$scratch/arm"
    rm -f -- "$scratch/original.go" "$scratch/mutation.log" "$scratch/restored.log" "$scratch/last.log"
    rmdir "$scratch"
}
trap cleanup EXIT
cd "$scratch/arm"
# A suffix such as _arm_test.go silently excludes the control on amd64.
control=internal/server/gzip_variant_override_test.go
test ! -e "$control"
test ! -e "$out"
exec > >(tee "$out") 2>&1
echo "run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT commit=$(git rev-parse HEAD)"
echo "runner=$ImageOS $ImageVersion"
go version
uname -srm
grep -m1 'model name' /proc/cpuinfo
grep MemTotal /proc/meminfo
export GOMAXPROCS=4
echo "GOMAXPROCS=$GOMAXPROCS GOFLAGS=$(go env GOFLAGS) CGO_ENABLED=$(go env CGO_ENABLED)"
echo 'Single client, 229 requests per page or one GET /script.js. Default benchmark duration 1s.'
check() {
    go test -count=1 -v -run '^Test(Embedded(GzipRepresentations|BrotliRepresentations|CompressionManifest)|StockCompressionQualityAtThreshold)$' ./internal/server
}
# An incorrect cache key must lose byte identity even when size/status/encoding
# are plausible. Require the exact failed test and exact diagnostic.
printf '%s\n' 'package server' 'func init() { embeddedCodings()["public/script.js"] = embeddedCodings()["public/style.css"] }' > "$control"
go list -f '{{range .TestGoFiles}}{{println .}}{{end}}' ./internal/server | grep -Fx "$(basename "$control")"
if check > "$scratch/mutation.log" 2>&1; then
    echo 'unexpected pass with the style.css slot substituted for script.js'
    cat "$scratch/mutation.log"
    exit 1
fi
grep -F -- '--- FAIL: TestEmbeddedGzipRepresentations/script.js' "$scratch/mutation.log"
grep -m1 -F 'gzip representation changed:' "$scratch/mutation.log"
grep -F -- '--- FAIL: TestEmbeddedBrotliRepresentations/script.js' "$scratch/mutation.log"
grep -m1 -F 'br representation changed:' "$scratch/mutation.log"
rm -- "$control" "$scratch/mutation.log"
# A wrong preference still produces a legal, decodable representation.
# The active capture must discriminate it at the precise threshold.
source_file=internal/server/compression.go
cp "$source_file" "$scratch/original.go"
sed -i 's/"br", "gzip", "deflate", "identity"/"gzip", "br", "deflate", "identity"/' "$source_file"
if cmp -s "$source_file" "$scratch/original.go"; then echo 'no preference mutation'; exit 1; fi
if check > "$scratch/mutation.log" 2>&1; then
    echo 'unexpected pass with gzip preferred to br'
    exit 1
fi
grep -F -- '--- FAIL: TestStockCompressionQualityAtThreshold/1.19.1/1024/br,_gzip ' "$scratch/mutation.log"
grep -m1 -F 'encoding gzip, vary Accept-Encoding; stock br Accept-Encoding' "$scratch/mutation.log"
cp "$scratch/original.go" "$source_file"
git diff --exit-code -- "$source_file"
rm -- "$scratch/original.go" "$scratch/mutation.log"
check | tee "$scratch/restored.log"
grep -F -- '--- PASS: TestEmbeddedGzipRepresentations/script.js' "$scratch/restored.log"
grep -F -- '--- PASS: TestEmbeddedBrotliRepresentations/script.js' "$scratch/restored.log"
grep -F -- '--- PASS: TestStockCompressionQualityAtThreshold/1.19.1/1024/br,_gzip ' "$scratch/restored.log"
rm -- "$scratch/restored.log"

for arm in control candidate candidate control candidate control control candidate; do
    echo "arm=$arm"
    if [[ $arm == control ]]; then
        printf '%s\n' 'package server' 'func init() { clear(embeddedCodings()) }' > "$control"
    fi
    go test -run '^$' -bench '^Benchmark(PageLoadGzip|PageLoadBrotli|PageLoadIdentity|ScriptJSCompressed)$' \
        -count=1 -benchmem ./internal/server | tee "$scratch/last.log"
    for name in PageLoadGzip PageLoadBrotli PageLoadIdentity ScriptJSCompressed; do
        grep -q "^Benchmark${name}-4[[:space:]]" "$scratch/last.log"
    done
    if [[ $arm == control ]]; then rm -- "$control"; fi
done
rm -- "$scratch/last.log"
git diff --exit-code
