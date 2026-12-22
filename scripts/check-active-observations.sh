#!/usr/bin/env bash
# Run against a detached checkout. No public recording is ever edited in place.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
git worktree add --quiet --detach "$work/tree" HEAD
cleanup() {
    cd "$root"
    git worktree remove --force "$work/tree"
    rm -f "$work/red.log" "$work/green.log" "$work/deepl"
    rmdir "$work"
}
trap cleanup EXIT
cd "$work/tree"
# Retain the current pin while substituting the frozen version response or
# executable identity. The observer must notice, even though the pin matches.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
for (const [name, key] of [
    ['basic-auth', 'validCredentialClearsLimit'],
    ['per-user-basic-auth', 'versionAfterAutoLogin'],
    ['host-whitelist', 'exactAllowed'],
    ['runtime-roundtrip', null],
]) {
    const path = 'tests/oracle/1.19.1/' + name + '.json';
    const current = JSON.parse(readFileSync(path));
    const old = JSON.parse(readFileSync('tests/oracle/sillytavern-1.19.0-' + name + '.json'));
    if (key) {
        assert.notEqual(current.observations[key].body, old.observations[key].body);
        current.observations[key] = old.observations[key];
    } else {
        assert.notEqual(current.binaryIdentity.sillyTavernVersion, old.binaryIdentity.sillyTavernVersion);
        current.binaryIdentity = old.binaryIdentity;
    }
    writeFileSync(path, JSON.stringify(current));
}
JS
replay() {
    go test -count=1 -v -run '^Test(StartGlobalBasicAuthMatchesPinnedNodeResponses|StartPerUserBasicAuthMatchesPinnedNode|StartHostWhitelistMatchesPinnedNodeHTTPResponses|RuntimeRoundTripFixtureCoherence)$' ./internal/app ./internal/startup
}
if replay >"$work/red.log" 2>&1; then
    echo 'Old responses carrying a new pin survived.'
    exit 1
fi
for assertion in 'full and focused valid-credential captures disagree' 'full and focused per-user login captures disagree' \
    'host "exactAllowed" and independent /version observations disagree' 'round-trip binary targeted "1.19.0", captured Node "1.19.1"'; do
    grep -F -- "$assertion" "$work/red.log" || { cat "$work/red.log"; exit 1; }
done
for name in basic-auth per-user-basic-auth host-whitelist runtime-roundtrip; do
    file="tests/oracle/1.19.1/$name.json"
    cp "$root/$file" "$file"
    cmp "$root/$file" "$file"
done
git diff --exit-code -- tests/oracle
replay | tee "$work/green.log"
for test in StartGlobalBasicAuthMatchesPinnedNodeResponses StartPerUserBasicAuthMatchesPinnedNode \
    StartHostWhitelistMatchesPinnedNodeHTTPResponses RuntimeRoundTripFixtureCoherence; do
    grep -F -- "--- PASS: Test$test (" "$work/green.log"
done

# Prove a 200 alone cannot qualify a character upload. Remove the AVIF
# decoder registration from this copy, then restore the source bytes.
decoder=internal/server/characters_import_formats.go
sed -i '\|github.com/gen2brain/gav1d/avif|d' "$decoder"
avif_uploads() {
    go test -count=1 -v -run '^TestStockAVIFUploads$' ./internal/server
}
if avif_uploads >"$work/red.log" 2>&1; then
    echo 'The upload check missed the decoder removal.'
    exit 1
fi
grep -F -- '--- FAIL: TestStockAVIFUploads/New' "$work/red.log"
grep -F -- 'acknowledged AVIF was not persisted' "$work/red.log"
grep -F -- '--- FAIL: TestStockAVIFUploads/Existing' "$work/red.log"
grep -F -- '--- FAIL: TestStockAVIFUploads/Profile' "$work/red.log"
cp "$root/$decoder" "$decoder"
git diff --exit-code -- "$decoder"
avif_uploads | tee "$work/green.log"
for name in New Existing Profile Rejected; do
    grep -F -- "--- PASS: TestStockAVIFUploads/$name (" "$work/green.log"
done

# A complete rejection keeps the staged bytes. Supplying a reserved name
# cannot have the same effect as omitting the name. Exercise each separately.
persona=internal/server/avatars_upload.go
persona_staging() {
    go test -count=1 -v -run '^TestStockPersonaUploadStaging$' ./internal/server
}
sed -i '/if !imageOK {/a\        _ = os.Remove(stagedPath)' "$persona"
if persona_staging >"$work/red.log" 2>&1; then
    echo 'The upload check missed premature cleanup.'
    exit 1
fi
grep -F -- '--- FAIL: TestStockPersonaUploadStaging/Truncated' "$work/red.log"
grep -F -- 'staged upload count = 0, stock = 1' "$work/red.log"
cp "$root/$persona" "$persona"
git diff --exit-code -- "$persona"
sed -i '/filename = startup.SanitizeUserFilename(filename)/a\        if filename == "" { filename = "unexpected.png" }' "$persona"
if persona_staging >"$work/red.log" 2>&1; then
    echo 'The upload check missed a generated name for an invalid overwrite.'
    exit 1
fi
grep -F -- '--- FAIL: TestStockPersonaUploadStaging/CON.png' "$work/red.log"
grep -F -- 'a rejected upload changed the installed avatars' "$work/red.log"
cp "$root/$persona" "$persona"
git diff --exit-code -- "$persona"
persona_staging | tee "$work/green.log"
for name in Truncated folder/avatar.png CON.png; do
    grep -F -- "--- PASS: TestStockPersonaUploadStaging/$name (" "$work/green.log"
done

# Drive the compiled child, including the startup configuration path. Build
# each revision here so a cached or externally supplied binary cannot mask a
# source mutation in the scratch checkout.
translate=internal/server/translate.go
deepl_replay() {
    GOTAVERN_BINARY="$work/deepl" go test -count=1 -v -run '^TestStockDeepLFormality$' ./tests/e2e
}
sed -i 's/formality = \*configured/formality = "default"/' "$translate"
CGO_ENABLED=0 go build -trimpath -o "$work/deepl" ./cmd/gotavern
if deepl_replay >"$work/red.log" 2>&1; then
    echo 'Fixed default formality survived.'
    exit 1
fi
grep -F -- 'DeepL form mismatch:' "$work/red.log" | sed -n '1p'
for name in configured-0 empty-env-0 environment-0 startup-0 restart-0; do
    grep -F -- "--- FAIL: TestStockDeepLFormality/$name (" "$work/red.log"
done
grep -F -- '--- PASS: TestStockDeepLFormality/default-0' "$work/red.log"
cp "$root/$translate" "$translate"
git diff --exit-code -- "$translate"
CGO_ENABLED=0 go build -trimpath -o "$work/deepl" ./cmd/gotavern
deepl_replay | tee "$work/green.log"
grep -F -- '--- PASS: TestStockDeepLFormality (' "$work/green.log"
test "$(grep -cF -- '--- PASS: TestStockDeepLFormality/' "$work/green.log")" = 24

# The five routes have independent observers. Introduce one error per route
# in the scratch build, retaining positive controls for each changed path.
translation_replay() {
    GOTAVERN_BINARY="$work/deepl" go test -count=1 -v -run '^TestStockTranslationPeers$' ./tests/e2e
}
sed -i \
    -e '/func .* serveTranslateLingva(/,/^}/s/if !outboundOK(response) {/if false {/' \
    -e 's/target.RawQuery = urlSearchParamsEncode/target.RawQuery += urlSearchParamsEncode/' \
    -e 's/range decodedChunks.scalar.(string)/range ""/' \
    -e '/payload.setMember("q", text)/i\    if text.array != nil { text = nodeString("coerced") }' \
    -e '/payload.setMember("target_lang", lang)/i\    if lang.array != nil { lang = nodeString("ZH") }' \
    "$translate"
CGO_ENABLED=0 go build -trimpath -o "$work/deepl" ./cmd/gotavern
if translation_replay >"$work/red.log" 2>&1; then
    echo 'The stock translation comparison missed the provider defects.'
    exit 1
fi
for name in lingva-error-json onering-replace-query yandex-string libre-array-text deeplx-typed-target; do
    grep -F -- "--- FAIL: TestStockTranslationPeers/$name (" "$work/red.log"
done
for name in lingva-ok-json onering-reserved yandex-chunks libre-key deeplx-traditional; do
    grep -F -- "--- PASS: TestStockTranslationPeers/$name (" "$work/red.log"
done
grep -F -- 'translation response = 200 "Hallo Welt", stock = 500' "$work/red.log"
grep -F -- 'provider target = GET /translate?text=old' "$work/red.log"
grep -F -- 'translation body = "lang=zh"' "$work/red.log"
cp "$root/$translate" "$translate"
git diff --exit-code -- "$translate"
CGO_ENABLED=0 go build -trimpath -o "$work/deepl" ./cmd/gotavern
translation_replay | tee "$work/green.log"
grep -F -- '--- PASS: TestStockTranslationPeers (' "$work/green.log"
test "$(grep -cF -- '--- PASS: TestStockTranslationPeers/' "$work/green.log")" = 19
