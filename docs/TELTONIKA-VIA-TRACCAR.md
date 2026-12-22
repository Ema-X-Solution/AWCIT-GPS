# Teltonika moves to the Traccar gateway, on the same port

Status: **branch only.** Nothing here is merged, deployed or applied to the server. The owner's word
comes before step 1 of the deployment.

## The change in one paragraph

Until 2026-12-22 a Teltonika device was decoded by our own socket listener on TCP 5027. After this
change it is decoded by Traccar, which listens on the same TCP 5027 and forwards every position to
`apps/ingest` exactly as it already does for GT06 on 5023. The device keeps the server address and the
port it was configured with: nothing is sent to a device, nothing is reconfigured on it, and no SIM or
APN changes. What moves is who answers on 5027, and the ingest stops publishing that port in the same
release so exactly one process can bind it.

```
before:  tracker --5027--> apps/ingest (Teltonika decoder) --+--> PostgreSQL
                                                              |
after:   tracker --5027--> traccar (Teltonika decoder) --forward--> apps/ingest --+--> PostgreSQL
                                     ^                                             |
                                     +------ replay (what the forward missed) -----+
```

The Teltonika decoder in `apps/ingest` stays compiled in and is the rollback path. While the manifest
names Traccar as the decoder, the ingest opens no listener at all (it says so once at startup).

## What the code changes, and why each piece

| File | Change | Why |
| --- | --- | --- |
| `packages/protocols/protocols/teltonika.json` | `decoder: traccar`, `route: gateway`; port stays **5027**, lifecycle stays `tested` | The manifest is the single source of truth for who decodes a protocol and which route its devices take. The port is a fact about the client's devices, so it does not move. |
| `apps/ingest/src/adapters/adapter-registry.ts` | zero listeners is a state, not an error; a configured port that no protocol of ours names is still refused | With every protocol decoded by Traccar there is nothing to bind. The old guard (which refuses a port nothing claims) still fires when a protocol *is* ours and the port does not match. |
| `apps/ingest/src/tcp/tcp-listener.service.ts` | logs "no device listener" and starts; a test may pass its own manifests | The direct path stays tested (rollback), without shipping a manifest that claims it is in use. |
| `docker-compose.yml` | the `ingest` service publishes **no** port; `DEVICE_PROBE_HOSTS` default becomes `teltonika=traccar,gt06=traccar` | Two processes cannot bind 5027. The API's readiness probe has to ask the service that owns the port. |
| `deploy/traccar/docker-compose.traccar.yml` | publishes `5027:5027/tcp` next to `5023:5023/tcp`; `TRACCAR_ENABLED_PROTOCOLS=teltonika:5027,gt06:5023` | Traccar 6 keeps protocol ports in its own table; the one-shot init sets exactly these two and switches the other 267 off. |
| `deploy/traccar/init-protocols.mjs` | the enabled list is parsed once and used as a map (the old code still referenced a `wanted` map that the batch change had replaced) | Re-running the init after this change would have crashed with `wanted is not defined`, i.e. the deploy that enables Teltonika in Traccar could not have run. Fixed here, covered by `deploy/test/init-protocols.test.mjs`. |
| `apps/api/src/config/api.config.ts` | probe default follows the port's owner | Same reason as the compose default. |

Nothing else moves: `ROUTE_ENFORCEMENT`, `LINKING_ENABLED`, `REPLAY_ENABLED` keep their values, the
acknowledgement contract on the ingest side is unchanged, and no migration is added.

## What happens to each part of the pipeline

- **Acknowledgement.** Traccar answers the device once it has stored the record in its own database.
  Our ACK-after-commit rule still applies where it always did (the forward endpoint writes and only
  then answers), but the device no longer waits for our database: a slow API now costs a replay, not
  an unacknowledged device.
- **Identity.** A forwarded record is hashed with the same v2 fingerprint as the socket path, from the
  same five values (IMEI, device time, fix time, coordinates, speed) plus the same ignition/voltage/
  battery-level projection. A record that arrives by both paths is one row, not two. The lab run below
  proves it on real frames.
- **Device linking.** A gateway device is created in Traccar before it reports (`LINKING_ENABLED=1`).
  This is not optional any more: `database.registerUnknown=false` makes Traccar close the connection of
  an IMEI it does not hold, so a Teltonika device that is not linked cannot report at all.
- **Replay.** Teltonika devices join the same replay coverage GT06 has. Anything the forward endpoint
  refused or missed is read back from Traccar's own positions (7-day buffer) and stored once.
- **Route enforcement.** A Teltonika device whose row still says `direct` is refused on the forward
  path with `wrong-route` when `ROUTE_ENFORCEMENT=1`. That is why the route flip is a deploy step, not
  a consequence of the deploy.

## Deployment, in order

Every command runs on the server as root, in `/opt/awcit-gps` unless it says otherwise. Nothing here
runs until the owner says so, and step 0 is what makes step 5 provable.

**0. Record the baseline** (nothing changes):

```bash
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' > /root/teltonika-move-before.txt
ss -ltn > /root/teltonika-ports-before.txt
# the per-vehicle snapshot: see "Before/after comparison" below
```

**1. Check the three switches** the move depends on:

```bash
grep -E 'ROUTE_ENFORCEMENT|LINKING_ENABLED|REPLAY_ENABLED' .env .env.ingest
```

All three must be `1`. If linking is off, stop.

**2. Register both cars in Traccar, without touching their route.** This is the step that cannot be
skipped or reordered: `database.registerUnknown=false` makes Traccar close the connection of an IMEI it
does not hold, so the devices must exist there before 5027 moves. `replay-backfill.js --link` does NOT
do this while the devices are still `direct` - the linker's work list is `route='gateway'` only - so the
device is created through the API the linker would have called:

```bash
docker compose exec -T ingest node -e '
const url = process.env.TRACCAR_URL, token = process.env.TRACCAR_TOKEN;
const imeis = ["864022087507553","862129085093692"];
(async () => {
  const list = await fetch(`${url}/api/devices`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json());
  const have = new Set(list.map(d => d.uniqueId));
  for (const imei of imeis) {
    if (have.has(imei)) { console.log(imei, "already in Traccar"); continue; }
    const res = await fetch(`${url}/api/devices`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: imei, uniqueId: imei }),
    });
    console.log(imei, res.status, res.ok ? "created" : await res.text());
  }
})();
'
psql "$TRACCAR_DB_URL" -Atc "select id, uniqueid from tc_devices where uniqueid in ('864022087507553','862129085093692')"
```

Nothing changes for the devices here: they are still connected to our listener and their route is still
`direct`.

Two things about this step, both measured in the lab on 2026-12-22 against a real Traccar 6.18.1 with a
non-administrator account that carries a device allowance (the shape production uses):

- it creates both devices with `200` and, run a second time, prints `already in Traccar` and creates
  nothing - it is safe to re-run;
- the devices it creates belong to the **ingest account**, so an administrator's `GET /api/devices` does
  not list them. The `psql` check above reads `tc_devices` directly and is the one that counts; do not
  conclude "not registered" from the API listing.

**3. Move the port.** Deploy the branch (the ingest container is recreated without the 5027 mapping),
copy the repository's Traccar files into the server's Traccar directory, and as soon as the port is
free bring Traccar up so it takes it:

```bash
# the deploy: merge to main, or ./deploy/deploy.sh <image:tag>

# The Traccar directory is NOT reset by the deploy. On 2026-12-22 it was running an
# init-protocols.mjs from 2026-12-15, which ignored the new list and left 5027 with no listener for
# about two minutes. This copies what the repository owns; traccar.xml stays the server's own file.
cd /opt/awcit-gps && bash deploy/traccar/install.sh
bash deploy/traccar/install.sh --check       # exit 2 if anything still differs

until ! ss -ltn | grep -q ':5027'; do sleep 1; done          # the ingest has released it
cd /opt/awcit-traccar && docker compose -p awcit-traccar -f docker-compose.traccar.yml up -d
docker compose -p awcit-traccar logs --tail 20 traccar-init
#   "teltonika on 5027, gt06 on 5023, N protocol(s) disabled"
#   "verified: every requested protocol is enabled on its port over TCP"
#   The init reads Traccar's table back and exits non-zero when a requested protocol is not on its port
#   over TCP: a PUT that answered 200 is not a listener.
cd /opt/awcit-gps && bash deploy/traccar/verify.sh
#   the three things that failed silently on 2026-12-22: the files on the host are the repository's,
#   every port the compose file enables is listening, and the ingest publishes none of them
ss -ltn | grep ':5027'                                       # Traccar holds it now
cd /opt/awcit-gps && docker ps --format '{{.Names}}	{{.Ports}}' | grep awcit-ingest-1   # no 5027 here
```

Traccar needs about ten seconds from `up` to opening its listeners; the devices retry and flush their
buffers. GT06 shares the container, so it takes the same ten seconds.

**4. Flip the two cars' route to `gateway`** - now that Traccar holds the port, not before:

```bash
docker compose exec -T ingest node scripts/db/classify-device-routes.mjs \
  --db "$DATABASE_URL" --traccar-db "$TRACCAR_DB_URL"          # dry run: expect gateway for both
docker compose exec -T ingest node scripts/db/classify-device-routes.mjs \
  --db "$DATABASE_URL" --traccar-db "$TRACCAR_DB_URL" --apply --apply-bindings
```

Between step 3 and this one (seconds) every record Traccar forwards is refused with `wrong-route` and
stays in Traccar's own `tc_positions`. The periodic replay picks them up once the route is `gateway`;
to make that immediate and provable, run the explicit backfill over the window:

```bash
docker compose exec -T ingest node apps/ingest/dist/forward/replay-backfill.js \
  --from "$(date -u -d '-10 minutes' +%FT%TZ)" --to "$(date -u +%FT%TZ)" --json
```

`stored: 0` here is fine if the periodic replay already ran: the rows are in our database either way,
which is what the verification checks.

**5. Verify the move** (this is the acceptance, not a formality):

```bash
docker compose logs --tail 100 ingest | grep -E 'No device listener|linked|created'
docker compose exec -T ingest node -e "fetch('http://127.0.0.1:5030/metrics').then(r=>r.text()).then(console.log)"
# stored rising, rejected 0, protocolMismatch 0
psql "$TRACCAR_DB_URL" -Atc "select count(*) from tc_positions"                    # Traccar is decoding
# our rows for the two cars, in the last 15 minutes:
psql "$DATABASE_URL" -Atc "select d.imei, count(*), max(p.ts) from positions p join devices d on d.id=p.device_id
  where d.imei in ('864022087507553','862129085093692') and p.ts > now() - interval '15 minutes' group by 1"
```

Then run the before/after comparison below and keep its output with the deploy record.

## Before/after comparison: what is measured, per vehicle

Measured for each of the two cars (`864022087507553`, `862129085093692`), on the same window length
(24 h before the cutover, 24 h after), so a difference is a difference in the path and not in the day.

| Measure | What it answers | Where it comes from |
| --- | --- | --- |
| positions stored | did anything stop arriving | `positions` count per device |
| last position, and how long ago | is the car reporting right now | `max(ts)` vs `now()` |
| time between consecutive positions (p50/p95/max) | did the reporting cadence change | `lag()` over `positions` |
| speed max/avg | is the speed value the same one the device sent | `positions.speed_kmh` |
| `gps_valid` ratio | is the fix flag still read the same way | `positions.gps_valid` |
| ignition on/off transitions | is IO 239 still mapped | `attributes->>'ignition'` |
| external / battery voltage, battery %, satellites | are the IO elements still decoded | `attributes->>'externalVoltageMv'`, `batteryVoltageMv`, `batteryLevelPct`, `satellites` |
| odometer | is mileage still read | `attributes->>'totalOdometerM'` and `odometerM` (the forward path writes both, plus the raw `io_16` the card reads) |
| distance per day | does the trip distance agree | `trips` summed per day |
| trips count | do trip boundaries still fire | `trips` per day |
| alerts by type | do overspeed/geofence rules still fire | `alerts` per day |
| duplicates and gaps | is replay/identity double-writing or losing | repeated `(device_id, ts)`, gaps > 5 min |

The snapshot is one SQL statement per measure; run it before the cutover and again 24 h after, and
compare the two JSON files. The queries live in `deploy/teltonika/compare.sql` with the exact column
names, and the run is:

```bash
psql "$DATABASE_URL" -At -f deploy/teltonika/compare.sql > /root/teltonika-compare-before.json
# after 24 h
psql "$DATABASE_URL" -At -f deploy/teltonika/compare.sql > /root/teltonika-compare-after.json
```

What a difference means:

- **No positions after the move, `rejected: wrong-route` in the metrics** → the route flip (step 2) did
  not apply, or applied to a different database.
- **No positions, `unregistered` in the metrics** → the device is not in Traccar or not in our table
  under the same identifier; check step 3 and `tc_devices`.
- **Positions arrive but ignition/voltage/battery are missing** → the attribute mapping regressed; the
  lab test below is the reference for what must be present.
- **Position count identical but `gps_valid` differs** → Traccar's `valid` flag is being read where the
  socket path used the satellite count; compare `docs/POSITION-ATTRIBUTES.md` before changing anything.
- **Distance differs while speed does not** → trip segmentation, not the decoder.

## Rollback, three steps

1. **Close 5027 on Traccar and keep GT06 as it was:** restore the previous
   `deploy/traccar/docker-compose.traccar.yml` (5023 only, `TRACCAR_ENABLED_PROTOCOLS=gt06:5023`) and
   `docker compose -p awcit-traccar -f docker-compose.traccar.yml up -d`. 5027 closes; the devices
   buffer again.
2. **Put the ingest back on 5027:** revert the merge on main (or deploy the previous image tag with
   `./deploy/deploy.sh <previous-tag>`). The reverted manifests make Teltonika `direct` again, so the
   ingest opens its own listener and publishes 5027 from the compose file.
3. **Flip the routes back:** `node scripts/db/classify-device-routes.mjs --db "$DATABASE_URL"
   --traccar-db "$TRACCAR_DB_URL" --apply --apply-bindings` → both devices back to `direct`, Traccar
   bindings cleared. The devices reconnect to the ingest and flush what they buffered.

Nothing in the rollback deletes a position, a trip or an alert: both paths write to the same tables
with the same identity, so the history built during the move stays valid afterwards. Traccar's own
buffer keeps its copy for 7 days and is not touched.

## The lab run (branch evidence)

See the pull request for the measured result: a simulated Teltonika device sending Codec 8 frames to
Traccar on 5027, Traccar forwarding to the ingest endpoint, and the stored row compared field by field
with the same frame through the direct decoder.
