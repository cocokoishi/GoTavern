#!/usr/bin/env bash
# GitHub-hosted Linux runner. Exercise the checked-in Compose service with
# the image built by this run. Only the unique project owns the test volume.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test -n "${RUNNER_TEMP:-}"
project="gt-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}-$RANDOM"
work=$(mktemp -d "$RUNNER_TEMP/compose.XXXXXXXX")
base=http://127.0.0.1:8000
compose() {
    docker compose --project-name "$project" -f docker-compose.yml "$@"
}
if [[ -n $(docker volume ls --quiet --filter "label=com.docker.compose.project=$project") ||
      -n $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]; then
    echo "Refusing to reuse Compose project $project" >&2
    exit 1
fi
cleanup() {
    compose down --volumes --timeout 20
    rm -rf -- "$work"
}
trap cleanup EXIT
docker tag gotavern:ci gotavern:local

get() {
    curl --noproxy '*' --connect-timeout 3 --max-time 12 --fail --silent --show-error \
        --cookie "$work/session" --cookie-jar "$work/session" "$@"
}
post() {
    get -H "X-CSRF-Token: $token" -H 'Content-Type: application/json' --data-binary "@$2" "$base/api/settings/$1"
}
boot() {
    compose up --detach --no-build --pull never --wait --wait-timeout 90
    container=$(compose ps --quiet gotavern)
    test -n "$container"
    test "$(docker inspect --format '{{.Image}}' "$container")" = "$(docker image inspect --format '{{.Id}}' gotavern:ci)"
    test "$(compose port gotavern 8000)" = "127.0.0.1:8000"
    test "$(docker exec "$container" id -u)" != 0
    # Going through the published socket also exercises the host allowlist.
    : > "$work/session"
    get -D "$work/headers" "$base/version" -o "$work/version"
    node tools/scoped/check-docker-runtime-pin.mjs image-version.json "$work/headers" "$work/version"
    # An independent decoder checks the actual image, with the same client
    # offer as Chrome. A self-consistent Go encoder/decoder pair cannot pass
    # if the browser bytes would be wrong.
    get -H 'Accept-Encoding: gzip, deflate, br' -D "$work/script-head" "$base/script.js" -o "$work/script-br"
    node - "$work" <<'JS'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const dir = process.argv[2];
const headers = fs.readFileSync(dir + '/script-head', 'ascii');
assert.match(headers, /^HTTP\/\S+ 200 /);
assert.match(headers, /^Content-Encoding: br\r?$/im);
const decoded = require('node:zlib').brotliDecompressSync(fs.readFileSync(dir + '/script-br'));
assert.deepEqual(decoded, fs.readFileSync('upstream/public/script.js'));
JS
    token=$(get "$base/csrf-token" | jq -er '.token | strings | select(length > 0)')
    post get "$work/empty" | jq -ej '.settings | strings | select(length > 0)' > "$work/settings"
}
echo '{}' > "$work/empty"
boot
original=$container
cp "$work/settings" "$work/fresh"
# src/endpoints/settings.js:206-225 formats the submitted object with
# JSON.stringify(body, null, 4). jq -S retains numeric tokens such as 1.0,
# which differ from the stock serializer. Compare the actual raw file and
# settings response bytes against stock formatting, including member order.
node - "$work" "$project" <<'JS'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const [dir, nonce] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(dir + '/fresh', 'utf8'));
assert.ok(!Object.hasOwn(doc, 'composeCheck'));
doc.composeCheck = { nonce, text: '更换容器 / café' };
fs.writeFileSync(dir + '/changed', JSON.stringify(doc));
fs.writeFileSync(dir + '/expected', JSON.stringify(doc, null, 4));
JS
post save "$work/changed" | jq -e '.result == "ok"' >/dev/null
docker exec "$container" sh -ec 'test -s /data/config.yaml; test -s /data/data/cookie-secret.txt; test -s /data/data/default-user/settings.json'
docker exec "$container" sh -ec 'printf "\n# %s\n" "$1" >> /data/config.yaml' _ "$project"
docker exec "$container" cat /data/data/default-user/settings.json > "$work/saved"
cmp "$work/expected" "$work/saved"
compose down --timeout 20
boot
test "$container" != "$original"
docker exec "$container" grep -Fqx "# $project" /data/config.yaml
# A fresh replacement with the right image identity could still be empty.
if cmp -s "$work/expected" "$work/fresh"; then echo "The write must change the fresh settings"; exit 1; fi
docker exec "$container" cat /data/data/default-user/settings.json > "$work/reopened"
cmp "$work/saved" "$work/reopened"
cmp "$work/expected" "$work/settings"
echo 'Host HTTP, authenticated settings save and full readback on a new container passed. The configuration survived.'
