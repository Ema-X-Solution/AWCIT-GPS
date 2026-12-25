#!/usr/bin/env bash
# Refuses to deploy a commit older than the one already live.
#
# Usage: deploy-guard.sh <candidate-sha> [current-image-file]
# Exit 0: deploy may proceed. Exit 10: stale candidate, skip (not an error).
# Any other exit: the check itself failed; the caller must not deploy.
#
# Why: CI runs finish out of order. Commit B can go green and deploy, then commit A's slower CI
# finishes and its deploy would silently roll production back to A. Concurrency serialises the
# deploys but says nothing about their order, so the order is checked here, on the server, against
# the image that is actually live (.current-image, written by deploy.sh; its tag is the commit SHA).
set -u

candidate="${1:?usage: deploy-guard.sh <candidate-sha> [current-image-file]}"
image_file="${2:-.current-image}"

# Nothing live yet (first deploy on this layout): nothing to regress from.
[ -f "$image_file" ] || { echo "deploy-guard: no $image_file yet, proceeding"; exit 0; }
current="$(cat "$image_file" 2>/dev/null || true)"
deployed="${current##*:}"
case "$deployed" in
  *[!0-9a-f]*|'')
    echo "deploy-guard: live image '$current' carries no commit SHA tag, proceeding" >&2
    exit 0 ;;
esac
[ "${#deployed}" -eq 40 ] || { echo "deploy-guard: live tag '$deployed' is not a full SHA, proceeding" >&2; exit 0; }

if [ "$candidate" = "$deployed" ]; then
  echo "deploy-guard: $candidate is already live, redeploying it is allowed"
  exit 0
fi

# The candidate must be a commit this checkout knows; the caller fetched main first.
git cat-file -e "$candidate^{commit}" 2>/dev/null || {
  echo "deploy-guard: candidate $candidate is not a known commit, refusing" >&2; exit 1; }

if git cat-file -e "$deployed^{commit}" 2>/dev/null; then
  if git merge-base --is-ancestor "$candidate" "$deployed"; then
    echo "deploy-guard: STALE candidate $candidate is an ancestor of live $deployed; skipping deploy"
    exit 10
  fi
  if git merge-base --is-ancestor "$deployed" "$candidate"; then
    echo "deploy-guard: candidate $candidate is newer than live $deployed, proceeding"
    exit 0
  fi
  # Diverged histories (a force-push rewrote main). Ancestry cannot order them, so fall back to
  # committer date: never replace live code with code committed earlier.
  candidate_at="$(git show -s --format=%ct "$candidate")"
  deployed_at="$(git show -s --format=%ct "$deployed")"
  if [ "$candidate_at" -lt "$deployed_at" ]; then
    echo "deploy-guard: STALE diverged candidate $candidate ($candidate_at) predates live $deployed ($deployed_at); skipping deploy"
    exit 10
  fi
  echo "deploy-guard: WARNING candidate $candidate and live $deployed have diverged; candidate is not older, proceeding" >&2
  exit 0
fi

# The live SHA is not in this history at all (rewritten away). Date is the only ordering left, and
# without the commit there is no date: refuse rather than guess. A deliberate rollback goes through
# the recorded previous image by hand, not through this workflow.
echo "deploy-guard: live commit $deployed is not in this history; refusing to guess the order" >&2
exit 10
