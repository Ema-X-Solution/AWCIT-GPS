#!/usr/bin/env bash
# The check that would have caught the 2026-12-22 incident.
#
# After `docker compose -p awcit-traccar up -d`, three things have to be true together, and none of
# them was checked before:
#
#   1. the files on the host are the repository's (install.sh --check) - the server had a two-week-old
#      init-protocols.mjs that ignored the new protocol list;
#   2. every protocol the compose file asks Traccar for is listening on its port - the old init left
#      Teltonika switched off and 5027 stayed dark for two minutes;
#   3. the ingest container does not publish a device port - two processes on 5027 is the failure that
#      makes the whole move pointless.
#
#   deploy/traccar/verify.sh            # on the server, after `up -d`
#
# Exits 0 only when all three hold, and names what failed otherwise.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${TRACCAR_DIR:-/opt/awcit-traccar}"
COMPOSE="${COMPOSE_FILE:-$TARGET/docker-compose.traccar.yml}"
INGEST_CONTAINER="${INGEST_CONTAINER:-awcit-gps-ingest-1}"

problems=0
fail() { echo "FAIL: $*" >&2; problems=$((problems + 1)); }

# 1. the files the deploy owns
if ! bash "$HERE/install.sh" --check; then
  fail "the Traccar directory does not match deploy/traccar (see above)"
fi

if [ ! -f "$COMPOSE" ]; then
  echo "FAIL: no compose file at $COMPOSE" >&2
  exit 1
fi

# 2. the protocols the compose file asks for, and the ports they should be on
wanted="$(grep -E '^[[:space:]]*TRACCAR_ENABLED_PROTOCOLS:' "$COMPOSE" | head -1 | sed -e 's/^[^:]*:[[:space:]]*//' -e 's/^"//' -e 's/"[[:space:]]*$//')"
if [ -z "$wanted" ]; then
  fail "TRACCAR_ENABLED_PROTOCOLS is not set in $COMPOSE: nothing would be enabled deliberately"
else
  IFS=',' read -r -a entries <<< "$wanted"
  for entry in "${entries[@]}"; do
    protocol="${entry%%:*}"
    port="${entry##*:}"
    if [ -z "$protocol" ] || [ -z "$port" ] || [ "$port" = "$entry" ]; then
      fail "cannot read '$entry' in TRACCAR_ENABLED_PROTOCOLS (expected protocol:port)"
      continue
    fi
    if ! ss -ltn 2>/dev/null | grep -q ":$port "; then
      fail "nothing is listening on $port, which $COMPOSE enables for $protocol"
      continue
    fi
    echo "ok: $protocol is listening on $port"
  done
fi

# 3. the ingest must not hold a device port
if command -v docker >/dev/null 2>&1; then
  published="$(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null | grep -F "$INGEST_CONTAINER" || true)"
  if [ -z "$published" ]; then
    echo "note: $INGEST_CONTAINER is not running; the ingest port check was skipped"
  else
    for port in $(grep -E '^[[:space:]]*-[[:space:]]*"[0-9]+:[0-9]+' "$COMPOSE" | sed -e 's/.*"\([0-9]\{1,5\}\):.*/\1/'); do
      if printf '%s' "$published" | grep -q ":$port->"; then
        fail "$INGEST_CONTAINER publishes $port, which $COMPOSE publishes for Traccar: one of them cannot bind it"
      fi
    done
    echo "ok: $INGEST_CONTAINER publishes no port that Traccar needs"
  fi
fi

if [ "$problems" -gt 0 ]; then
  echo "$problems problem(s): the Traccar stack is not serving what the repository asks for" >&2
  exit 1
fi
echo "Traccar is serving exactly the protocols and ports the repository declares"
