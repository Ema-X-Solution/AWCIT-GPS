# The device layer: Traccar in front, our ingest behind it

How devices reach AWCIT GPS now, how they will reach it once Traccar decodes for us, how a single
device moves over, and how it moves back. Written for the person doing the change at 2 a.m.

## Today (since 2026-12-22)

```
tracker --TCP 5027--> traccar (teltonika decoder) --forward--> apps/ingest --> PostgreSQL
```

- Devices are configured with **server `awcit.tech`, port `5027`, TCP, Codec 8** - unchanged. What
  changed is who answers on 5027: Traccar, not our own listener. `docs/TELTONIKA-VIA-TRACCAR.md` is the
  record of the move, the deployment order and the rollback.
- Port 5027 is published by the `traccar` container (next to 5023 for GT06); the `ingest` container
  publishes no device port at all.
- The Teltonika adapter is still in `apps/ingest/src/adapters` and still compiled in: it is the rollback
  path, and the manifest decides whether it opens a listener. While the manifest names Traccar, the
  ingest logs "no device listener" once at startup and binds nothing.
- Nothing else knows about the device: trips, alerts, geofences and reports all read our own tables.

The section below describes the shape of the layer and the older single-port state; where it says the
ingest answers on 5027, read it as "the decoder on 5027".

## With Traccar in front

```
tracker --TCP 5027--> traccar (official image, decode only)
                          |  HTTP POST, one position per record, x-awcit-forward-secret
                          v
                   apps/ingest /ingest/forward  (dedupe, store)
                          |
                          +--> PostgreSQL  (source of truth: trips, reports, map)
                          |
                   apps/ingest replay job --GET /api/positions--> traccar
```

- **Traccar** is the pinned official image `traccar/traccar:6.18.1`, unmodified. It decodes the
  protocol, stores what it decoded in its own PostgreSQL database, and forwards each position to us.
  It is a buffer, never a source of truth.
- **apps/ingest** gains an HTTP endpoint on `127.0.0.1:5030` (`/ingest/forward`) that takes the
  forwarder's JSON, checks the shared secret, resolves the device **by IMEI**, and writes through the
  same pipeline the device socket uses. It stays a separate process from apps/api, so a busy fleet
  cannot slow the dashboard down and vice versa.
- **Replay** is a job inside apps/ingest. Every 5 minutes it reads Traccar's stored positions for the
  last 60 minutes and pushes the ones our database is missing. It is idempotent: run it twice, run it
  from two processes, nothing is written twice.
- Devices are keyed by **IMEI** everywhere in our code. Traccar's internal device id changes when
  Traccar is reinstalled, so it is stored only as a diagnostic.

### Identity of a forwarded record

Traccar's forwarder sends no device message id, so the record's content is its identity: sha256 over
IMEI, device time, fix time, latitude, longitude and speed (`positions.fingerprint`, unique together
with `ts`). The replay path also stores Traccar's position id, which is unique together with `ts`.

Not IMEI + fix time + device time: two records can share a timestamp, and when they differ in
position they are two records. The primary key of `positions` is (device, time, fingerprint), so the
database itself holds both of them and still stores a re-delivered record once (migration 0017, on
its own branch). Traccar's position id is the second key on the replay path.

## The three recovery operations

They answer three different questions and must not be confused with each other. All three write
through the same pipeline as the live forwarder, so the rules (trips, overspeed, geofence) run exactly
once per record: a duplicate is recognised by the database and never re-runs them.

**Replay** - automatic, every `REPLAY_INTERVAL_SECONDS`. Each device continues from its own cursor in
`device_replay_state.last_to`, in chunks of `REPLAY_CHUNK_MINUTES`, bounded by what Traccar still
holds (`REPLAY_RETENTION_HOURS`). A device that cannot be read keeps its own window open in
`pending_since`; it never holds back the rest of the fleet.

**Backfill** - `replay-backfill.js --from ... --to ...`. A historical window, with its own per-device
progress in `backfill_from` / `backfill_to`, separate from the periodic cursor. It resumes where it
stopped, skips devices it already finished, and starts again when asked for a different window.
Progress is written after every accounted chunk and only after those records are committed, so a kill
at any point costs at most one chunk of re-reading and never skips a record.

**Repair** - `replay-backfill.js --repair --from ... --to ...`. Re-reads the whole range for every
device and inserts whatever is missing, ignoring all saved progress and touching neither the periodic
cursor nor the backfill's own. It exists because a checkpoint can only say where a previous run got
to, never that the rows behind it are still there. Running it twice must insert nothing the second
time; that is the test of it.

Repair is a session, not a position. Each invocation generates a session id and stores it beside its
own progress, and only a pass of that same session resumes from it: a second repair re-reads the whole
range it was asked for, which is the only way it can find damage done since the first one. The
position lives in `device_replay_state.repair_to` with `repair_session`; progress from another session
is ignored, never trusted.

Every one of them reports what it did per device: eligible, attempted, completed, pending, failed,
plus stored, duplicate, rejected and unaccounted for records. A run that leaves work behind exits
non-zero (2 for pending, 3 for a device with no Traccar id), and `scripts/loadtest/compare.mjs`
verifies the result per device by record identity, not by a fleet-wide total.

### The identity contract, and how to undo it

Phase 1 added `positions.fingerprint` and every write path fills it. Phase 2 (migration
`0025_position_identity_contract`) is the contract: the column is NOT NULL and part of the primary key,
so the key is (device, time, content) and two different records inside one millisecond are two records.
There is no table rebuild; `positions` is partitioned by time, so both keys already carry the partition
column and the change is a constraint swap.

The migration is guarded twice. It does nothing if the key is already there, so a database contracted by
hand is not broken by it, and it refuses to run while any row has no fingerprint, because a missing
fingerprint is a write path that skipped it and inventing a value would hide that.

`rollback.sql` in the same directory returns the database to the phase-1 key. The old key is narrower,
so it can always be applied, but it would have to lose a record to do it: if any (device, time) pair
holds more than one row, the rollback refuses and deletes nothing. Those rows have to be moved or
archived first, or the database stays on the phase-2 key. That refusal is the point: a rollback that
quietly dropped the second record of a millisecond would lose data the contract phase exists to keep.

`scripts/db/contract-rollback-proof.mjs` proves all of it on a scratch database built from the
migrations alone, with a writer inserting continuously while the key changes: it applies the contract,
rolls it back, applies it again (a no-op), and checks that every insert the writer reported success for
is still there, that no fingerprint is stored twice, that two records in one millisecond coexist, and
that the rollback then refuses rather than dropping one.

Two scripts check what a recovery run actually produced, and both compare identities rather than
counts, because equal totals hide one record lost and another invented:

- `scripts/loadtest/concurrency-check.mjs` runs a single worker and then two, each arm from the same
  cleared state, and compares positions, trips (vehicle, start, end, endpoints) and alerts per device.
  It captures each worker's own summary and fails unless both workers read something over the same
  devices: a "second worker" that did nothing is not a concurrency test.
- `scripts/loadtest/alert-check.mjs` builds the case the overspeed rule exists for (limit 80 km/h, 60,
  100 sustained past the 30 s window, back to 60, then above again) and requires the expected two
  alerts per device from both arms, at the same instants. The load dataset's constant 32 km/h can
  never raise one, so an alert count from it would mean nothing.

All of it assumes one timezone: Traccar runs on UTC (`TZ` and `-Duser.timezone=UTC` in the compose
file), PostgreSQL stores UTC, and the ingest and API work in UTC. Window bounds passed to the backfill
must carry `Z` or an offset; the command refuses them otherwise, because a bound read as local time
would silently land hours away from the records it was meant to cover.

## Moving one device over

1. Confirm the device is registered in AWCIT GPS (its IMEI is in Settings → devices) and enabled.
2. In Teltonika Configurator, change only the **port** (5027 → 5027 on the Traccar host; during a
   staged rollout, the Traccar test port), keep the same server address, TCP, Codec 8. Send the
   config over the air or with an SMS command if the device is not reachable by cable.
3. Watch the device in the dashboard: the marker moves, `last_seen` updates, a trip appears.

Both paths can run at once. That is the whole point: while Traccar listens on its own port, the
existing ingest port stays exactly as it is, and every device we have not moved keeps working
untouched.

## Moving one device back

1. In Teltonika Configurator, set the port back to `5027` (the ingest container's port).
2. Nothing else: the old path never stopped, and the history already in our database is untouched.

If the rollback is for the whole fleet, stop the Traccar container and leave port 5027 alone; devices
that were on Traccar reconnect to the old port as soon as their configuration is changed back.

## What has to stay running for the un-migrated devices

| Piece | Why it has to stay |
| --- | --- |
| `ingest` container with its TCP listener on 5027 | Every device not yet moved still connects here. |
| `api` and `web` | Unchanged; they read our database only. |
| PostgreSQL | Unchanged; both paths write to it. |

Traccar's container is additive: its own database, its own ports, its own token. Stopping it cannot
affect a device on the old path.

## Traccar's own configuration (configuration only, no fork)

```xml
<!-- deploy/traccar/traccar.xml -->
<entry key='database.driver'>org.postgresql.Driver</entry>
<entry key='database.url'>jdbc:postgresql://db:5432/traccar</entry>
<entry key='database.user'>awcit</entry>
<entry key='database.password'>…</entry>
<entry key='database.registerUnknown'>false</entry>

<entry key='web.address'>127.0.0.1</entry>
<entry key='web.port'>8082</entry>
<entry key='web.serviceAccountToken'>…</entry>
<entry key='geocoder.enable'>false</entry>
<entry key='filter.enable'>false</entry>
<entry key='event.enable'>false</entry>

<entry key='forward.type'>json</entry>
<entry key='forward.url'>http://ingest:5030/ingest/forward</entry>
<entry key='forward.header'>x-awcit-forward-secret: …</entry>
<entry key='forward.retry.enable'>true</entry>
<entry key='forward.retry.delay'>5000</entry>
<entry key='forward.retry.count'>3</entry>
<entry key='forward.retry.limit'>100</entry>
```

Two facts about 6.18.1 that cost time to find and are worth writing down:

- **Protocol ports are not in the XML any more.** They live in Traccar's own table and are edited
  through `PUT /api/protocols/{id}`. A fresh Traccar opens **one port per protocol, 5001-5269**, so
  `deploy/traccar/init-protocols.mjs` sets the Teltonika port and switches every other protocol to
  `DISABLED` on first start. Without it a server exposes 269 listening ports.
- **`forward.type` defaults to a URL-style forwarder** that sends a bare GET. With `forward.type=json`
  the body is the one our endpoint reads: `{position:{…}, device:{uniqueId:"<IMEI>"}}`, speed in
  knots, `power`/`battery` already in volts, `io113` the battery percentage.

Retention: `deploy/traccar/retention.sh` deletes Traccar's positions older than `TRACCAR_RETENTION_DAYS`
(24 h by default). It bounds Traccar's disk and the replay window at the same time: a recovery can
only reach as far back as Traccar still holds.

## Swapping Traccar out later

Everything Traccar-specific is in three places: `apps/ingest/src/forward/traccar-client.ts` (its API),
`traccar-payload.ts` (its JSON shape) and `deploy/traccar/`. Our endpoint takes plain JSON, so
another decoder that posts the same records works unchanged, and our own TCP adapter is still in the
tree: moving a device back needs nothing but a port change.
