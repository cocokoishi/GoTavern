#!/usr/bin/env bash
# Fail when a commit in the pushed range carries an identity that is not part of this project.
#
# WHY THIS EXISTS. Twice now a subagent committed with `noreply@anthropic.com` (git config -c, or the
# GIT_AUTHOR_* environment), which GitHub renders as an outside account on the public contributors list.
# The fix is not another history rewrite: it is a gate that makes the recurrence red on the push that
# introduces it, while the commit is still local and cheap to amend.
#
# An allowlist rather than a denylist, because a denylist only names the mistake that has already happened.
set -euo pipefail
if (( $# > 1 )); then
  echo "usage: bash scripts/check-commit-identity.sh [commit-range]" >&2
  exit 2
fi
if (( $# == 1 )); then
  [[ -n "$1" && "$1" != -* ]] || { echo "expected a commit range, not a git option" >&2; exit 2; }
  revisions=("$1")
elif [[ -z "${GITHUB_EVENT_BEFORE:-}" || "$GITHUB_EVENT_BEFORE" =~ ^0{40}$ ]]; then
  # Manual/scheduled runs and the first push have no previous commit.
  revisions=(--max-count=20 HEAD)
else
  # An unavailable nonzero push base is an error, not permission to narrow
  # a potentially large pushed range to the latest twenty commits.
  [[ "$GITHUB_EVENT_BEFORE" =~ ^[a-f0-9]{40}$ ]] || { echo "invalid push base" >&2; exit 2; }
  revisions=("${GITHUB_EVENT_BEFORE}..HEAD")
fi

# A failed command inside process substitution does not fail the read loop.
# Collect the records first and refuse both errors and an empty selection.
if ! history=$(git log --format='%h%x09%ae%x09%ce%x09%s' "${revisions[@]}" --); then
  echo "could not read commit identities across ${revisions[*]}" >&2
  exit 1
fi
if [[ -z "$history" ]]; then
  echo "no commits selected across ${revisions[*]}" >&2
  exit 1
fi

allowed='108864988\+cocokoishi@users.noreply.github.com|glados@aperturescience.invalid|datamaid@example.invalid|sd-comfy@local|consolidation@example.invalid|e2c-batch2@example.invalid|ci@gotavern.invalid'
bad=0
while IFS=$'\t' read -r sha author_email committer_email subject; do
  for email in "${author_email}" "${committer_email}"; do
    if ! printf '%s\n' "${email}" | grep -qxE "${allowed}"; then
      echo "commit ${sha} carries ${email}: ${subject}" >&2
      bad=1
    fi
  done
done <<< "$history"

if [ "${bad}" -ne 0 ]; then
  echo "" >&2
  echo "The identity on a commit is part of the public record. Set it from the project's own configuration" >&2
  echo "(git config user.name / user.email, already set in this repository) and do not pass -c user.*" >&2
  echo "or GIT_AUTHOR_*/GIT_COMMITTER_* when committing." >&2
  exit 1
fi
echo "commit identities are all project identities across ${revisions[*]}"
