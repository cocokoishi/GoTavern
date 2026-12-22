#!/usr/bin/env bash
# Read-only: verify the published prerelease, uploaded archive and actual
# live tag. The release's target_commitish can legitimately be a branch label.
set -euo pipefail
tag=v0.1.0-beta.2
[[ "${GITHUB_EVENT_NAME:?}" == push && "${GITHUB_REF_TYPE:?}" == tag && "${GITHUB_REF_NAME:?}" == "$tag" ]]
[[ "${RELEASE_COMMIT:?}" =~ ^[0-9a-f]{40}$ && "${RELEASE_LINUX_DIGEST:?}" =~ ^sha256:[0-9a-f]{64}$ ]]
[[ "$(git rev-parse HEAD)" == "$RELEASE_COMMIT" ]]
base="repos/${GITHUB_REPOSITORY:?}"

# This handoff may publish only the versioned image after GitHub exposes
# the matching prerelease. Reject a classifier or stable-channel regression.
[[ "$(bash scripts/classify-version-tag.sh "$tag")" == prerelease ]]
gh api "$base/releases/latest" | jq -e --arg tag "$tag" '
  (.tag_name | type == "string" and length > 0) and .tag_name != $tag and
  .draft == false and .prerelease == false
' >/dev/null
gh api "$base/releases/tags/$tag" | jq -e --arg tag "$tag" --arg digest "$RELEASE_LINUX_DIGEST" '
  .tag_name == $tag and .draft == false and .prerelease == true and
  (.published_at | type == "string" and length > 0) and
  ([.assets[] | select(.name == "gotavern-linux-amd64.tar.gz")] |
    length == 1 and .[0].state == "uploaded" and .[0].digest == $digest)
' >/dev/null

object=$(gh api "$base/git/ref/tags/$tag" | jq -ce --arg ref "refs/tags/$tag" 'select(.ref == $ref) | .object')
for ((depth=0; depth<=12; depth++)); do
  type=$(jq -er '.type' <<<"$object"); sha=$(jq -er '.sha' <<<"$object")
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]]
  case "$type" in
    commit) [[ "$sha" == "$RELEASE_COMMIT" ]]; exit ;;
    tag) object=$(gh api "$base/git/tags/$sha" | jq -ce --arg sha "$sha" 'select(.sha == $sha) | .object') ;;
    *) exit 1 ;;
  esac
done
echo 'could not peel the published Beta 2 tag to the released commit' >&2
exit 1
