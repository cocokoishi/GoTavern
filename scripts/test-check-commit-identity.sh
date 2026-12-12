#!/usr/bin/env bash
# Real local Git histories only. Nothing in this fixture touches the checkout's
# identity, index, branches, or remotes.
set -euo pipefail
check="$(cd "$(dirname "$0")" && pwd)/check-commit-identity.sh"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
unset GITHUB_EVENT_BEFORE GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
git init --quiet "$tmp/repo"
cd "$tmp/repo"
git config user.name 'Local CI fixture'
git config user.email ci@gotavern.invalid
git config commit.gpgSign false
pass=0
fail=0
expect() {
  local label=$1 outcome=$2 message=$3 rc=0
  shift 3
  "$@" >"$tmp/log" 2>&1 || rc=$?
  if [[ ( "$outcome" == pass && "$rc" == 0 ) || ( "$outcome" == refuse && "$rc" != 0 ) ]] &&
      grep -qF "$message" "$tmp/log"; then
    echo "ok: $label"
    pass=$((pass+1))
  else
    echo "not ok: $label (status $rc)" >&2
    cat "$tmp/log" >&2
    fail=$((fail+1))
  fi
}
expect 'failed git log on unborn HEAD' refuse 'could not read commit identities' bash "$check"
git commit --quiet --allow-empty -m first
base=$(git rev-parse HEAD)
git commit --quiet --allow-empty -m second
expect 'manual dispatch without a push base' pass 'all project identities' bash "$check"
expect 'first push with zero base' pass 'all project identities' env GITHUB_EVENT_BEFORE="$(printf '%040d' 0)" bash "$check"
expect 'ordinary push' pass 'all project identities' env GITHUB_EVENT_BEFORE="$base" bash "$check"
expect 'unavailable push base' refuse 'could not read commit identities' env GITHUB_EVENT_BEFORE="$(printf '%040d' 1)" bash "$check"
expect 'nonexistent explicit range' refuse 'could not read commit identities' bash "$check" missing-ref..HEAD
expect 'empty selection' refuse 'no commits' bash "$check" HEAD..HEAD
git commit --quiet --allow-empty --author='Fixture <unlisted@example.invalid>' -m 'unlisted author'
expect 'manual dispatch checks authors' refuse 'carries unlisted@example.invalid' bash "$check"
bad=$(git rev-parse HEAD)
git commit --quiet --allow-empty -m 'allowed again'
expect 'manual dispatch checks more than HEAD' refuse 'carries unlisted@example.invalid' bash "$check"
expect 'explicit range excludes unrelated history' pass 'all project identities' bash "$check" "$bad..HEAD"
git config user.email unlisted-committer@example.invalid
git commit --quiet --allow-empty --author='Fixture <ci@gotavern.invalid>' -m 'unlisted committer'
expect 'push checks committers' refuse 'carries unlisted-committer@example.invalid' env GITHUB_EVENT_BEFORE="$bad" bash "$check"
git config user.email ci@gotavern.invalid
for _ in {1..19}; do git commit --quiet --allow-empty -m 'valid history'; done
expect 'the twentieth commit is inspected' refuse 'carries unlisted-committer@example.invalid' bash "$check"
git commit --quiet --allow-empty -m 'twentieth valid commit'
expect 'the no-push window is bounded at twenty' pass 'all project identities' bash "$check"
echo "identity controls passed=$pass failed=$fail"
test "$fail" -eq 0
