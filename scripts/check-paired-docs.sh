#!/usr/bin/env bash
# The verifier's API fixture and HTTP peers execute on loopback only.
set -euo pipefail
node --test tests/perf/q22-evidence.test.mjs tests/perf/q22-record-baseline.test.mjs

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
# Keep the text above the general 13 px floor, but make each ratio too
# small at a 720 px layout. The browser must measure the actual glyphs.
sed '/^    \.ratio {/s/32px/24px/' docs/assets/benchmark.svg > "$scratch/benchmark.svg"
if cmp -s "$scratch/benchmark.svg" docs/assets/benchmark.svg; then
    echo 'Could not shrink the ratio font in the scratch figure.' >&2
    exit 1
fi
if node tools/check-figure-a11y.mjs --dark "$scratch/benchmark.svg" --out "$scratch/rejected.json"; then
    echo 'The browser accepted unreadable ratios.' >&2
    exit 1
fi
jq -e '.failures | length == 1 and (.[0] | startswith("FIGURE-MOBILE-HERO: benchmark.svg"))' "$scratch/rejected.json"
node tools/check-figure-a11y.mjs --out "$scratch/restored.json"
jq -e '(.failures | length) == 0 and ([.checks[] | select(.id == "FIGURE-MOBILE-HERO" and .ok)] | length) == 2' "$scratch/restored.json"
