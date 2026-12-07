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

# If the host is nearly full, free unused images before pulling the new one.
avail_kb="$(df -Pk / | awk 'NR==2 {print $4}')"
if [ "${avail_kb:-0}" -lt 3145728 ]; then
  echo "Low disk (${avail_kb}K free), pruning unused images first" >&2
  docker image prune -a -f >/dev/null 2>&1 || true
fi

IMAGE="$NEW" "${COMPOSE[@]}" pull
IMAGE="$NEW" "${COMPOSE[@]}" up -d --remove-orphans
if health; then
  echo "$NEW" > "$PREV_FILE"
  # The front proxy resolves the web container's name once at startup; a deploy gives the web
  # container a new address, so reload the proxy to pick it up instead of serving 502.
  if docker inspect awcit-front-proxy >/dev/null 2>&1; then
    docker exec awcit-front-proxy nginx -s reload >/dev/null 2>&1 || echo "warning: could not reload the front proxy" >&2
  fi
  # Drop every older build of this app from the host. Tagged images were never pruned before, so
  # they piled up until the disk filled and a deploy failed with "no space left on device".
  # The current image and the previous one (the rollback target) are kept.
  keep_images="$NEW $PREV"
  docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' \
    | awk -v keep="$keep_images" 'BEGIN { n = split(keep, k, " ") } $1 ~ /^ghcr\.io\/ema-x-solution\/awcit-gps:/ { for (i = 1; i <= n; i++) if ($1 == k[i]) next; print $2 }' \
    | sort -u | xargs -r docker rmi -f >/dev/null 2>&1 || true
  # Dangling layers and stopped build containers left by the pull.
  docker image prune -f >/dev/null || true
  echo "Deployed $NEW"
else
  echo "Health check failed for $NEW" >&2
  if [ -n "$PREV" ]; then
    echo "Rolling back to $PREV" >&2
    IMAGE="$PREV" "${COMPOSE[@]}" up -d --remove-orphans
  fi
  exit 1
fi
