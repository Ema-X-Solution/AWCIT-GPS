#!/usr/bin/env bash
# Runs on the server (called over SSH by GitHub Actions): ./deploy.sh <image:tag>
#
# Blue/green. Two slots exist for api and web (api-blue/api-green, web-blue/web-green). A deploy
# starts the idle slot on the new image, waits until it answers, and only then points the proxy at
# it. If the new slot never turns healthy the switch never happens, so the live site keeps serving
# the previous image the whole time. After the switch the previous slot stays up for a grace
# period so in-flight requests and nginx's cached DNS entry land on something that still answers.
set -euo pipefail
cd "$(dirname "$0")/.."

NEW="${1:?usage: deploy.sh <image:tag>}"
COMPOSE=(docker compose -f docker-compose.yml)
PROXY=awcit-front-proxy
# The proxy mounts this host directory read-only, so every file the deploy changes is written on the
# host and only read inside the container.
PROXY_DIR=/opt/awcit-front-proxy/conf.d
PROXY_CONF=$PROXY_DIR/awcit-https.conf
# Deliberately not *.conf: nginx includes /etc/nginx/conf.d/*.conf at the http level, and `set`
# is only allowed inside a server block, so the file has to be included by name.
ACTIVE_NAME=active-slot.inc
ACTIVE_CONF=/etc/nginx/conf.d/$ACTIVE_NAME
# Any image already on the host; --user 0 because the directory is root-owned.
HELPER="$NEW"
GRACE_SECONDS="${DEPLOY_GRACE_SECONDS:-30}"
STATE_FILE=.active-slot
IMAGE_FILE=.current-image
PROJECT=awcit-gps
# Set when the preflight asked for the write window, so the migrate step knows to close it.
WINDOW_OPENED=0

log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# The server still carries a docker-compose.override.yml from the single-container layout (it mapped
# the host ports the old proxy needed). The slot layout publishes no host ports, and an override that
# still names api/web would add services with no image, so it is reported and left out. This has to
# sit after log() is defined: bash runs top-down, and the first version called log() before it existed.
if [ -f docker-compose.override.yml ]; then
  log "ignoring the server's docker-compose.override.yml:"
  sed -n '1,20p' docker-compose.override.yml | while IFS= read -r line; do log "    $line"; done
fi

ACTIVE="$(cat "$STATE_FILE" 2>/dev/null || true)"
case "$ACTIVE" in
  blue) NEXT=green ;;
  green) NEXT=blue ;;
  *) ACTIVE=""; NEXT=blue ;;   # first run on the slot layout
esac
log "deploying $NEW to slot $NEXT (live slot: ${ACTIVE:-none})"

# --- helpers -------------------------------------------------------------
# The slots are not published on the host, so ask the container itself.
container_ok() { # service url
  "${COMPOSE[@]}" exec -T "$1" node -e "fetch('$2').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
}
wait_healthy() { # container url [tries]
  local i
  for i in $(seq "${3:-${DEPLOY_HEALTH_TRIES:-40}}"); do
    if container_ok "$1" "$2"; then log "$1 is answering"; return 0; fi
    sleep 3
  done
  return 1
}
# Writes one file into the proxy's directory. It is root-owned and mounted read-only into the
# container, so the write goes through a throwaway container running as root with it mounted rw.
proxy_put() { # filename, content on stdin
  docker run --rm --user 0 -i -v "$PROXY_DIR:/c" "$HELPER" sh -c "cat > /c/$1"
}
write_active() { # slot
  printf 'set $awcit_api api-%s:4000;\nset $awcit_web web-%s:3000;\n' "$1" "$1" | proxy_put "$ACTIVE_NAME"
  log "proxy include now points at slot $1"
}
proxy_test() { docker exec "$PROXY" nginx -t >/dev/null 2>&1; }
proxy_reload() { docker exec "$PROXY" nginx -s reload >/dev/null 2>&1; }
through_proxy() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "https://awcit.tech$1" 2>/dev/null || true; }

# The one-time change to the server's proxy config: the two fixed upstreams become the include the
# deploy rewrites on every switch. Backed up first; nothing is reloaded unless nginx -t passes.
BACKUP=""
# Returns non-zero when the file is neither patched already nor in the one shape this script knows
# how to patch. The caller then aborts before the switch: a surprise on the server must never leave
# the proxy pointing at containers the deploy is about to remove.
patch_proxy_conf() {
  if grep -qF "include $ACTIVE_CONF;" "$PROXY_CONF" 2>/dev/null; then
    log "$PROXY_CONF already includes $ACTIVE_CONF"
    return 0
  fi
  if ! grep -qF 'set $awcit_api api:4000;' "$PROXY_CONF" 2>/dev/null; then
    log "ERROR: $PROXY_CONF has neither the active-slot include nor the old fixed upstream"
    return 1
  fi
  BACKUP="$PROXY_CONF.bak-$(date -u +%Y%m%d%H%M%S)"
  log "one-time patch of $PROXY_CONF (backup $BACKUP)"
  docker run --rm --user 0 -v "$PROXY_DIR:/c" "$HELPER" \
    cp "/c/$(basename "$PROXY_CONF")" "/c/$(basename "$BACKUP")"
  # The canonical file from the repo: the fixed api upstream becomes the include, and the literal
  # proxy_pass http://web:3000 becomes the variable - the live config never had that second half.
  proxy_put "$(basename "$PROXY_CONF")" < deploy/proxy/awcit-https.conf
  grep -qF "include $ACTIVE_CONF;" "$PROXY_CONF"
}

rollback_proxy() {
  log "rolling the proxy back"
  if [ -n "$ACTIVE" ]; then
    write_active "$ACTIVE" || true
  elif [ -n "$BACKUP" ]; then
    proxy_put "$(basename "$PROXY_CONF")" < "$BACKUP" || true
  fi
  proxy_test && proxy_reload || log "warning: could not reload the proxy after the rollback"
}

# --- 1. free space if the host is nearly full ----------------------------
avail_kb="$(df -Pk / | awk 'NR==2 {print $4}')"
if [ "${avail_kb:-0}" -lt 3145728 ]; then
  log "low disk (${avail_kb}K free), pruning unused images first"
  docker image prune -a -f >/dev/null 2>&1 || true
fi

# --- 2. pull, check the database, then migrate ---------------------------
# The prune above runs before the pull, because its whole point is to make room for it. Nothing else
# touches the database until the preflight below has answered.
IMAGE="$NEW" "${COMPOSE[@]}" pull

# The preflight decides whether this release may migrate with the slots still serving writes. It exits
# 0 for "safe", 10 for "this needs the write window", 20 for "refuse" and anything else for "the check
# itself failed"; only 0 and 10 are allowed to reach the migrate step.
preflight() {
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint node migrate \
    scripts/db/deploy-preflight.mjs "$@" > /tmp/awcit-preflight.out 2>&1
  echo $?
}
log "preflight: checking the database with $NEW"
PREFLIGHT_CODE="$(preflight || true)"
sed -n '1,40p' /tmp/awcit-preflight.out 2>/dev/null | while IFS= read -r line; do log "  $line"; done
case "$PREFLIGHT_CODE" in
  0) log "preflight: safe to migrate with the live slots serving" ;;
  10)
    # The window: no writer may touch the tables while a contract migration swaps them. Ingest first
    # (it writes positions), then the live api slot, so the site answers nothing it cannot serve.
    log "preflight: this release needs the write window; stopping ingest and api-$ACTIVE"
    WINDOW_OPENED=1
    if ! "${COMPOSE[@]}" stop ingest >/dev/null 2>&1; then
      log "could not stop ingest for the write window; nothing was migrated"
      exit 1
    fi
    if [ -n "$ACTIVE" ] && ! "${COMPOSE[@]}" stop "api-$ACTIVE" >/dev/null 2>&1; then
      log "could not stop api-$ACTIVE for the write window; restarting ingest and stopping"
      "${COMPOSE[@]}" start ingest >/dev/null 2>&1 || true
      exit 1
    fi
    # The stops reported success; confirm nothing is still running against the database before a contract
    # migration swaps the key, because a writer that survived the stop is the failure this window prevents.
    for svc in ingest api-$ACTIVE; do
      if [ -z "$svc" ] || [ "$svc" = "api-" ]; then continue; fi
      if "${COMPOSE[@]}" ps --status running --services 2>/dev/null | grep -qx "$svc"; then
        log "$svc is still running; the write window is not open, nothing was migrated"
        "${COMPOSE[@]}" start ingest >/dev/null 2>&1 || true
        if [ -n "$ACTIVE" ]; then "${COMPOSE[@]}" start "api-$ACTIVE" >/dev/null 2>&1 || true; fi
        exit 1
      fi
    done
    PREFLIGHT_CODE="$(preflight --window || true)"
    if [ "$PREFLIGHT_CODE" != "0" ]; then
      log "preflight still refuses with the window open ($PREFLIGHT_CODE); restarting what was stopped"
      if [ -n "$ACTIVE" ]; then "${COMPOSE[@]}" start "api-$ACTIVE" >/dev/null 2>&1 || true; fi
      "${COMPOSE[@]}" start ingest >/dev/null 2>&1 || true
      exit 1
    fi
    ;;
  *)
    log "preflight refused the upgrade ($PREFLIGHT_CODE); nothing was migrated and nothing was stopped"
    exit 1
    ;;
esac

log "running migrations with $NEW"
IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps migrate

# The protocol catalog is a projection of the registry this release carries, so the release writes it.
# Two runs, not one: the first projects, the second only reports, and the release continues only when
# the second finds nothing left to write. A sync that exits 0 with rows still disagreeing is exactly
# the state this check exists to catch.
sync_catalog() {
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/sync-protocols.mjs --db "$DATABASE_URL" --apply' > /tmp/awcit-catalog-sync.out 2>&1 || return 1
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/sync-protocols.mjs --db "$DATABASE_URL"' > /tmp/awcit-catalog-verify.out 2>&1 || return 2
  grep -q '"drift": 0' /tmp/awcit-catalog-verify.out || return 3
  grep -q '"written": 0' /tmp/awcit-catalog-verify.out || return 4
  return 0
}
log "syncing the protocol catalog with $NEW"
if ! sync_catalog; then
  log "the protocol catalog did not sync or did not verify clean; this release stops here"
  sed -n '1,40p' /tmp/awcit-catalog-sync.out 2>/dev/null | while IFS= read -r line; do log "  $line"; done
  sed -n '1,40p' /tmp/awcit-catalog-verify.out 2>/dev/null | while IFS= read -r line; do log "  verify: $line"; done
  # The schema is already migrated at this point, so leaving stopped services down helps nobody: put
  # back what this release stopped. Whether the previous slot can still serve the migrated schema is
  # not assumed here - it is measured, and said out loud either way.
  if [ "${WINDOW_OPENED:-0}" = "1" ]; then
    log "restoring the services this release stopped"
    if [ -n "$ACTIVE" ]; then "${COMPOSE[@]}" start "api-$ACTIVE" >/dev/null 2>&1 || true; fi
    "${COMPOSE[@]}" start ingest >/dev/null 2>&1 || true
    if [ -n "$ACTIVE" ] && wait_healthy "api-$ACTIVE" http://127.0.0.1:4000/api/health; then
      log "service restored on api-$ACTIVE after the failed release; the catalog was not synced"
    else
      log "ERROR: api-$ACTIVE did not answer after the failed release; the site is down and needs a person"
    fi
  else
    log "no service was stopped for this release; the live slot kept serving throughout"
  fi
  exit 1
fi
grep -E '"(protocols|models|written|drift)"' /tmp/awcit-catalog-verify.out | while IFS= read -r line; do log "  catalog: $line"; done

# Close the window as soon as the schema is in place: the old slot comes back on its own image (docker
# start, not compose up, so it is not recreated on the new tag), and ingest follows at step 6.
if [ "${PREFLIGHT_CODE:-0}" = "0" ] && [ "${WINDOW_OPENED:-0}" = "1" ] && [ -n "$ACTIVE" ]; then
  log "write window closed: starting api-$ACTIVE again"
  "${COMPOSE[@]}" start "api-$ACTIVE" >/dev/null 2>&1 || true
  wait_healthy "api-$ACTIVE" http://127.0.0.1:4000/api/health || log "warning: api-$ACTIVE did not answer after the window"
fi

# --- 3. start the idle slot and wait for it -----------------------------
log "starting api-$NEXT and web-$NEXT"
IMAGE="$NEW" "${COMPOSE[@]}" up -d --no-deps "api-$NEXT" "web-$NEXT"
if ! wait_healthy "api-$NEXT" http://127.0.0.1:4000/api/health; then
  log "api-$NEXT never answered; the live slot was never touched, stopping the new slot"
  "${COMPOSE[@]}" stop "api-$NEXT" "web-$NEXT" >/dev/null 2>&1 || true
  exit 1
fi
if ! wait_healthy "web-$NEXT" http://127.0.0.1:3000/; then
  log "web-$NEXT never answered; the live slot was never touched, stopping the new slot"
  "${COMPOSE[@]}" stop "api-$NEXT" "web-$NEXT" >/dev/null 2>&1 || true
  exit 1
fi

# --- 4. switch the proxy to the healthy slot ----------------------------
write_active "$NEXT"
written="$(cat "$PROXY_DIR/$ACTIVE_NAME" 2>/dev/null || true)"
case "$written" in
  *"api-$NEXT:4000"*"web-$NEXT:3000"*) log "proxy include points at slot $NEXT" ;;
  *)
    log "the proxy include did not take slot $NEXT; the live slot was never switched"
    "${COMPOSE[@]}" stop "api-$NEXT" "web-$NEXT" >/dev/null 2>&1 || true
    exit 1 ;;
esac
if ! patch_proxy_conf; then
  log "not touching the proxy: its config on the server is not what this deploy expects"
  "${COMPOSE[@]}" stop "api-$NEXT" "web-$NEXT" >/dev/null 2>&1 || true
  exit 1
fi
if ! proxy_test; then
  log "nginx rejected the config after the switch"
  rollback_proxy
  "${COMPOSE[@]}" stop "api-$NEXT" "web-$NEXT" >/dev/null 2>&1 || true
  exit 1
fi
proxy_reload
log "proxy reloaded onto slot $NEXT"

code=""; page=""
for _ in $(seq 1 10); do
  code="$(through_proxy /api/health)"; page="$(through_proxy /)"
  if [ "$code" = "200" ] && [ "$page" = "200" ]; then break; fi
  sleep 1
done
if [ "$code" != "200" ] || [ "$page" != "200" ]; then
  log "the proxy answered health=$code page=$page after the switch; going back"
  rollback_proxy
  exit 1
fi
log "https://awcit.tech answers 200 on /api/health and /"

# --- 5. the new slot is live --------------------------------------------
printf '%s\n' "$NEXT" > "$STATE_FILE"
printf '%s\n' "$NEW" > "$IMAGE_FILE"
log "slot $NEXT is live on $NEW"

# --- 6. ingest and the retired containers -------------------------------
log "restarting ingest on the new image"
IMAGE="$NEW" "${COMPOSE[@]}" up -d --no-deps ingest

# The old slot, and the pre-slot api/web containers on the very first run, keep their sockets for
# the grace period: nginx holds a resolved address for up to 10s after the reload, and requests
# already proxied still need an answer. Then they go.
log "leaving the previous containers up for ${GRACE_SECONDS}s"
sleep "$GRACE_SECONDS"
if [ -n "$ACTIVE" ] && [ "$ACTIVE" != "$NEXT" ]; then
  "${COMPOSE[@]}" stop "api-$ACTIVE" "web-$ACTIVE" >/dev/null 2>&1 || true
fi
for svc in api web; do
  ids="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$svc" || true)"
  if [ -n "$ids" ]; then
    # shellcheck disable=SC2086
    docker rm -f $ids >/dev/null 2>&1 || true
  fi
done

# --- 7. images: keep this build and the one before it -------------------
keep_images="$NEW $(cat "$IMAGE_FILE.prev" 2>/dev/null || true)"
printf '%s\n' "$NEW" > "$IMAGE_FILE"
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' \
  | awk -v keep="$keep_images" 'BEGIN { n = split(keep, k, " ") } $1 ~ /^ghcr\.io\/ema-x-solution\/awcit-gps:/ { for (i = 1; i <= n; i++) if ($1 == k[i]) next; print $2 }' \
  | sort -u | xargs -r docker rmi -f >/dev/null 2>&1 || true
docker image prune -f >/dev/null || true

log "deployed $NEW on slot $NEXT"
