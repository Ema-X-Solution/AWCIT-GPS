#!/usr/bin/env bash
# Runs on the server (called over SSH by GitHub Actions): ./deploy.sh <image:tag>
# Pulls the new image, restarts the stack, checks health, and rolls back to the previous image if the check fails.
set -euo pipefail
cd "$(dirname "$0")/.."
NEW="$1"
PREV_FILE=.current-image
PREV="$(cat "$PREV_FILE" 2>/dev/null || true)"

health() {
  for _ in $(seq 30); do
    if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}

IMAGE="$NEW" docker compose pull
IMAGE="$NEW" docker compose up -d --remove-orphans
if health; then
  echo "$NEW" > "$PREV_FILE"
  docker image prune -f >/dev/null
  echo "Deployed $NEW"
else
  echo "Health check failed for $NEW" >&2
  if [ -n "$PREV" ]; then
    echo "Rolling back to $PREV" >&2
    IMAGE="$PREV" docker compose up -d --remove-orphans
  fi
  exit 1
fi
