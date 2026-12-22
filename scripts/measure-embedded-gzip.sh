#!/usr/bin/env bash
# Compare the same committed handler, with and without its immutable gzip
# variants. Only the control test binary sees the extra init function.
set -euo pipefail
out=${1:?expected a new output file}
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)
git worktree add --quiet --detach "$scratch/arm" HEAD
cleanup() {
    cd "$repo"
    git worktree remove --force "$scratch/arm"
    rm -f -- "$scratch/mutation.log" "$scratch/restored.log" "$scratch/last.log"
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
    go test -count=1 -v -run '^TestEmbeddedGzip(Representations|Manifest)$' ./internal/server
}
# An incorrect cache key must lose byte identity even when size/status/encoding
# are plausible. Require the exact failed test and exact diagnostic.
printf '%s\n' 'package server' 'func init() { embeddedGzip()["public/script.js"] = embeddedGzip()["public/style.css"] }' > "$control"
go list -f '{{range .TestGoFiles}}{{println .}}{{end}}' ./internal/server | grep -Fx "$(basename "$control")"
if check > "$scratch/mutation.log" 2>&1; then
    echo 'unexpected pass with the style.css slot substituted for script.js'
    cat "$scratch/mutation.log"
    exit 1
fi
grep -F -- '--- FAIL: TestEmbeddedGzipRepresentations/script.js' "$scratch/mutation.log"
grep -m1 -F 'gzip representation changed:' "$scratch/mutation.log"
rm -- "$control" "$scratch/mutation.log"
check | tee "$scratch/restored.log"
grep -F -- '--- PASS: TestEmbeddedGzipRepresentations/script.js' "$scratch/restored.log"
rm -- "$scratch/restored.log"

for arm in control candidate candidate control candidate control control candidate; do
    echo "arm=$arm"
    if [[ $arm == control ]]; then
        printf '%s\n' 'package server' 'func init() { clear(embeddedGzip()) }' > "$control"
    fi
    go test -run '^$' -bench '^Benchmark(PageLoadGzip|PageLoadIdentity|ScriptJSCompressed)$' \
        -count=1 -benchmem ./internal/server | tee "$scratch/last.log"
    for name in PageLoadGzip PageLoadIdentity ScriptJSCompressed; do
        grep -q "^Benchmark${name}-4[[:space:]]" "$scratch/last.log"
    done
    if [[ $arm == control ]]; then rm -- "$control"; fi
done
rm -- "$scratch/last.log"
git diff --exit-code
