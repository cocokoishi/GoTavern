#!/usr/bin/env bash
# A faster runner used to spread the same cold fill across more requests.
# Clear a populated cache in a disposable checkout, then run two fixed sizes
# against the restored benchmark. Normal comparison still runs independently.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)
git worktree add --quiet --detach "$scratch/tree" HEAD
cleanup() {
    cd "$repo"
    git worktree remove --force "$scratch/tree"
    rm -f -- "$scratch/bench_test.go" "$scratch/mutation.log" "$scratch/2x" "$scratch/3x"
    rmdir "$scratch"
}
trap cleanup EXIT
cd "$scratch/tree"
source_file=internal/server/bench_test.go
cp "$source_file" "$scratch/bench_test.go"
sed -i '/if entries, retained := characterCardCacheMemoryCost();/i\	resetCharacterCardCache()' "$source_file"
if cmp -s "$source_file" "$scratch/bench_test.go"; then echo 'Missing cache mutation' >&2; exit 1; fi
exercise() {
    go test -count=1 -run '^$' -bench '^BenchmarkCharactersAllScale$/^cards_10000_4KB_image$' \
        -benchtime="$1" -benchmem ./internal/server
}
if exercise 1x >"$scratch/mutation.log" 2>&1; then
    echo 'A cold cache must disqualify a warm workload' >&2
    exit 1
fi
grep -F 'character list cache is not warm: 0/10000 cards, 0 bytes' "$scratch/mutation.log"
cp "$scratch/bench_test.go" "$source_file"
git diff --exit-code -- "$source_file"
for rounds in 2 3; do
    exercise "${rounds}x" | tee "$scratch/${rounds}x"
done
python3 - "$scratch" <<'PY'
import re, sys
from pathlib import Path
measurements = []
for n in [2, 3]:
    log = (Path(sys.argv[1]) / f'{n}x').read_text(encoding='utf8')
    rows = re.findall(r'(\d+)\s+[\d.]+ ns/op\s+(\d+) wire-B/op\s+(\d+) B/op\s+(\d+) allocs/op', log)
    if 'BenchmarkCharactersAllScale/cards_10000_4KB_image-' not in log or len(rows) != 1 or int(rows[0][0]) != n:
        raise SystemExit(f'Expected exactly one row from {n} warm requests')
    measurements.append([int(x) for x in rows[0][1:]])
for name, first, second in zip(['wire-B/op', 'B/op', 'allocs/op'], *measurements):
    print(name, first, second)
    if min(first, second) <= 0 or abs(second / first - 1) > .15:
        raise SystemExit(f'Fixed-iteration {name} moved beyond the 15% budget')
PY
