#!/usr/bin/env bash
# Runs on the server (called over SSH by GitHub Actions): ./deploy.sh <image:tag>
# Pulls the new image, restarts the stack, checks health, and rolls back to the previous image if the check fails.
set -euo pipefail
cd "$(dirname "$0")/.."
NEW="$1"
PREV_FILE=.current-image

# Read only API_HOST_PORT from .env (the file is not sourced, so odd characters in other values cannot break the script).
API_HOST_PORT="$(grep -E '^API_HOST_PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r' || true)"
API_HOST_PORT="${API_HOST_PORT:-4000}"

# A server-local override (for example different host ports) is used when present.
COMPOSE=(docker compose -f docker-compose.yml)
if [ -f docker-compose.override.yml ]; then COMPOSE+=(-f docker-compose.override.yml); fi
PREV="$(cat "$PREV_FILE" 2>/dev/null || true)"

health() {
  for _ in $(seq 30); do
    if curl -fsS "http://127.0.0.1:${API_HOST_PORT}/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}

IMAGE="$NEW" "${COMPOSE[@]}" pull
IMAGE="$NEW" "${COMPOSE[@]}" up -d --remove-orphans
if health; then
  echo "$NEW" > "$PREV_FILE"
  docker image prune -f >/dev/null
  echo "Deployed $NEW"
else
  echo "Health check failed for $NEW" >&2
  if [ -n "$PREV" ]; then
    echo "Rolling back to $PREV" >&2
    IMAGE="$PREV" "${COMPOSE[@]}" up -d --remove-orphans
  fi
  exit 1
fi
