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
API=${API:-$PROJECT-api-1}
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

echo "2/4 protocol transports, checked one by one"
# The lab runs every protocol this repository ships a manifest for, and nothing else. The list is the
# one `scripts/protocols/generate-manifests.mjs` prints as `(lab) TRACCAR_ENABLED_PROTOCOLS`, so a batch
# adds its protocols by regenerating, not by editing this script.
LAB_PROTOCOLS=${LAB_PROTOCOLS:-gps103:5001,tk103:5002,gl100:5003,gl200:5004,t55:5005,xexun:5006,totem:5007,enfora:5008,meiligao:5009,gt06:5023}
protocol_list=$(printf '%s' "$LAB_PROTOCOLS" | sed "s/:[0-9]\+//g; s/,/','/g")
psql_ <<SQL
UPDATE tc_protocols SET transport = 'TCP' WHERE protocol IN ('$protocol_list') AND transport <> 'TCP';
SQL

# Name, port and transport for each protocol, checked against the list rather than assumed: a row on
# another port is a device that connects to a listener nobody expects, and a row left DISABLED is a
# protocol the lab would silently never exercise.
bad=0
for entry in $(printf '%s' "$LAB_PROTOCOLS" | tr ',' ' '); do
  protocol=${entry%%:*}
  port=${entry##*:}
  row=$(psql_ -tAc "select port || ':' || transport from tc_protocols where protocol = '$protocol'" | tr -d ' ')
  if [ -z "$row" ]; then
    echo "  $protocol: no row in Traccar's tc_protocols" >&2
    bad=$((bad + 1))
    continue
  fi
  actual_port=${row%%:*}
  actual_transport=${row##*:}
  if [ "$actual_port" != "$port" ]; then
    echo "  $protocol: port $actual_port, expected $port" >&2
    bad=$((bad + 1))
  fi
  if [ "$actual_transport" != "TCP" ]; then
    echo "  $protocol: transport $actual_transport, expected TCP" >&2
    bad=$((bad + 1))
  fi
  [ "$actual_port" = "$port" ] && [ "$actual_transport" = TCP ] && echo "  $protocol: port $port, TCP"
done
if [ "$bad" != "0" ]; then
  echo "refusing to continue: $bad problem(s) in Traccar's protocol table" >&2
  exit 1
fi

others=$(psql_ -tAc "select count(*) from tc_protocols where transport <> 'DISABLED' and protocol not in ('$protocol_list')")
if [ "$others" != "0" ]; then
  echo "refusing to continue: $others protocol(s) outside the lab list are switched on in Traccar" >&2
  psql_ -c "select protocol, port, transport from tc_protocols where transport <> 'DISABLED' order by protocol;"
  exit 1
fi
echo "  nothing outside the lab list is switched on"

echo "3/4 restart Traccar"
docker restart "$TRACCAR" >/dev/null
sleep 12

echo "4/4 every listener answers over TCP from inside the lab network"
# The table says a port is enabled; only a connection says a listener exists. This runs inside the api
# container, on the lab's own network, so it measures what a device would reach - not the host.
docker exec -i "$API" node - "$LAB_PROTOCOLS" <<'JS'
const targets = process.argv[2].split(',').map((entry) => entry.split(':'));
const net = require('net');
const probe = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port }, () => { socket.destroy(); resolve(true); });
  socket.setTimeout(2000, () => { socket.destroy(); resolve(false); });
  socket.on('error', () => resolve(false));
});
(async () => {
  // Traccar opens its listeners some seconds after the process starts, so a single probe measures the
  // restart rather than the protocol. Each port is retried until a deadline, and only a port that is
  // still closed at the deadline is a failure.
  const deadline = Date.now() + 90_000;
  const results = [];
  for (const [protocol, port] of targets) {
    let open = false;
    while (!open && Date.now() < deadline) {
      open = await probe('traccar', Number(port));
      if (!open) await new Promise((r) => setTimeout(r, 2000));
    }
    results.push([protocol, port, open]);
  }
  for (const [protocol, port, open] of results) console.log(`  ${protocol}: traccar:${port} ${open ? 'OPEN' : 'CLOSED'}`);
  process.exit(results.every(([, , open]) => open) ? 0 : 1);
})();
JS
echo "done: read-only account, every protocol on its port and on TCP, every listener answering"
