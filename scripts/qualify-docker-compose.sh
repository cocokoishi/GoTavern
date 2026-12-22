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
    token=$(get "$base/csrf-token" | jq -er '.token | strings | select(length > 0)')
    post get "$work/empty" | jq -eS '.settings | fromjson | objects' > "$work/settings"
}
echo '{}' > "$work/empty"
boot
original=$container
cp "$work/settings" "$work/fresh"
jq -e 'has("composeCheck") | not' "$work/settings" >/dev/null
jq -eS --arg nonce "$project" '.composeCheck = { nonce: $nonce, text: "更换容器 / café" }' \
    "$work/settings" > "$work/changed"
post save "$work/changed" | jq -e '.result == "ok"' >/dev/null
docker exec "$container" sh -ec 'test -s /data/config.yaml; test -s /data/data/cookie-secret.txt; test -s /data/data/default-user/settings.json'
docker exec "$container" sh -ec 'printf "\n# %s\n" "$1" >> /data/config.yaml' _ "$project"
compose down --timeout 20
boot
test "$container" != "$original"
docker exec "$container" grep -Fqx "# $project" /data/config.yaml
# A fresh replacement with the right image identity could still be empty.
if cmp -s "$work/changed" "$work/fresh"; then echo "The write must change the fresh settings"; exit 1; fi
cmp "$work/changed" "$work/settings"
echo 'Host HTTP, authenticated settings save and full readback on a new container passed. The configuration survived.'
