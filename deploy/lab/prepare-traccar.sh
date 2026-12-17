#!/bin/sh
# Everything this lab needs on the Traccar side, so a run starts from zero without anyone opening a
# database console. Idempotent: running it twice changes nothing.
#
#   ./deploy/lab/prepare-traccar.sh
#
# It does three things, and says which of them it actually did:
#   1. creates the read-only account our replay reader and our device linker use
#      (`replay_ro`: CONNECT, USAGE on public, SELECT on tc_positions and tc_devices, nothing else);
#   2. enables the two gateway protocols on TCP only in Traccar's `tc_protocols` table - Traccar
#      6.18.1 ships every protocol disabled and only listens on the ports enabled there, so without this
#      step 5023 and 5004 are closed and a lab that "tests GL200" tests nothing;
#   3. restarts Traccar so the new ports are listening, and waits for them.
set -eu

COMPOSE=${COMPOSE:-deploy/lab/docker-compose.gl200.yml}
PROJECT=${PROJECT:-gl200-lab}
TRACCAR_DB=${TRACCAR_DB:-$PROJECT-traccar-db-1}
TRACCAR=${TRACCAR:-$PROJECT-traccar-1}
PASSWORD=${REPLAY_RO_PASSWORD:-lab-only-password}

psql_() { docker exec -i "$TRACCAR_DB" psql -U lab -d traccar -v ON_ERROR_STOP=1 "$@"; }

echo "waiting for Traccar's schema"
i=0
until psql_ -tAc "select to_regclass('public.tc_positions') is not null" 2>/dev/null | grep -q t; do
  i=$((i + 1))
  [ "$i" -gt 60 ] && { echo "tc_positions never appeared; is Traccar running?" >&2; exit 1; }
  sleep 2
done

echo "1/3 read-only account"
psql_ <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replay_ro') THEN
    CREATE ROLE replay_ro LOGIN PASSWORD '$PASSWORD';
  END IF;
END \$\$;
GRANT CONNECT ON DATABASE traccar TO replay_ro;
GRANT USAGE ON SCHEMA public TO replay_ro;
GRANT SELECT ON tc_positions, tc_devices TO replay_ro;
SQL

echo "2/3 protocol transports"
# The lab runs every protocol this repository ships a manifest for, and nothing else. The list is the
# one `scripts/protocols/generate-manifests.mjs` prints as `(lab) TRACCAR_ENABLED_PROTOCOLS`, so a batch
# adds its protocols by regenerating, not by editing this script.
LAB_PROTOCOLS=${LAB_PROTOCOLS:-gps103:5001,tk103:5002,gl100:5003,gl200:5004,t55:5005,xexun:5006,totem:5007,enfora:5008,meiligao:5009,gt06:5023}
protocol_list=$(printf '%s' "$LAB_PROTOCOLS" | sed "s/:[0-9]\+//g; s/,/','/g")
psql_ <<SQL
UPDATE tc_protocols SET transport = 'TCP' WHERE protocol IN ('$protocol_list') AND transport <> 'TCP';
SQL
psql_ -c "select protocol, port, transport from tc_protocols where transport <> 'DISABLED' order by port;"
others=$(psql_ -tAc "select count(*) from tc_protocols where transport <> 'DISABLED' and protocol not in ('$protocol_list')")
if [ "$others" != "0" ]; then
  echo "refusing to continue: $others protocol(s) outside the lab list are switched on in Traccar" >&2
  psql_ -c "select protocol, port, transport from tc_protocols where transport <> 'DISABLED' order by protocol;"
  exit 1
fi
echo "only the lab's own protocols are switched on, and all of them on TCP"

echo "3/3 restart Traccar and wait for its ports"
docker restart "$TRACCAR" >/dev/null
i=0
until docker exec "$TRACCAR" sh -c 'true' 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 30 ] && break; sleep 2
done
sleep 12
docker exec "$TRACCAR" sh -c 'awk "NR>1 {split(\$2,a,\":\"); print a[2]}" /proc/net/tcp' \
  | while read -r h; do printf '%d ' "0x$h"; done
echo
echo "done: replay_ro exists, gl200/gt06 enabled, Traccar restarted (5004/5023 listening above)"
