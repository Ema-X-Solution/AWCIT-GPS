# Forwarding positions to Electron AVL (PB)

AWCIT pushes the positions of chosen vehicles to Electron AVL, the platform PB reads its trucks on. The
partner's own document is the source of truth for the protocol: **Electron AVL Provider API Guide
v1.1** (19/07/2026, 6 pages), received from `Azait@etisalat-gps.com` on 2026-12-21.

## What is sent

One event per stored position, `event_code` 2 (a periodic position report), to
`https://electronapi.spb.com.sa/avl/v1/telemetry` or, up to a thousand at a time, to
`/v1/telemetry/batch`. The key travels in `X-Electron-Api-Key`.

| Field | Source | Notes |
| --- | --- | --- |
| `device_id`, `mobile_id` | `devices.imei` | Electron routes and de-duplicates on it |
| `unit_id` | `vehicles.electron_unit_id`, or the IMEI | the car's own override when it has one; frozen on the queue row |
| `event_code` | constant | 2 |
| `event_time` | `positions.ts` | epoch **seconds**, UTC, the moment the position was recorded |
| `lat`, `lon` | `positions.lat/lon` | WGS84 |
| `speed` | `positions.speed_kmh` | km/h |
| `heading`, `alt` | `positions.heading/altitude` | omitted when absent, never 0 as a stand-in |
| `fix_status` | `positions.gps_valid` | 1 valid, 0 no fix |
| `sats_used` | `positions.satellites` | |
| `ignition` | attribute `ignition` | 1 / 0 |
| `external_power` | attribute `externalVoltageMv` | the same 5 V rule the dashboard uses |
| `voltage` | `externalVoltageMv / 1000` | volts |
| `internal_voltage` | `batteryVoltageMv / 1000` | volts |
| `fuel_level_pct` | attribute `fuelLevelPct` | |
| `odometer_km` | `totalOdometerM` (or `odometerM`) `/ 1000` | km |
| `signal_strength_dbm` | attribute `gsmSignal` | |

Every optional field is sent **only** when we hold a value inside the guide's own range. A field we do
not have, or whose value falls outside the range, is left out - the guide's §4.2 rule. A position with
no GPS fix is not queued at all: 0,0 is not a place.

## Which vehicles

The decision is the **group's**, not the car's. A vehicle group carries the entity it belongs to
(«الجهة/الشركة», `vehicle_groups.entity`) and a switch, `electron_enabled`. Every car in a group whose
switch is on is forwarded; a car in a group that is off, or in no group at all, is not.

That means the two edits people actually make need nothing else: adding a car to the group starts it
and taking it out stops it, because the queue insert reads the car's group at the moment the position
is stored.

```sql
-- a group that reports to PB
UPDATE vehicle_groups SET entity = 'PB', electron_enabled = true WHERE name = '<group name>';
-- stop the whole group, keeping the label for later
UPDATE vehicle_groups SET electron_enabled = false WHERE name = '<group name>';
-- one car whose unit id is not its IMEI
UPDATE vehicles SET electron_unit_id = 'SIM-U1' WHERE plate = '<plate>';
```

`vehicles.electron_unit_id` is nullable on purpose: the default is the device's IMEI, so a fleet needs
no per-car work at all.

The «الجهة/الشركة» field and the switch are database columns today; the vehicles screen does not show
them yet.

## How often

The guide's §6 rule: **one event per vehicle every 30 seconds while it is working, one per hour while
it is stationary and switched off.** Our devices report every ten seconds or so, so the rule is applied
where the queue is written and the extra reports are dropped.

- "Working" is `speed > 0` **or** `ignition = true`: a truck creeping in traffic reports speed, a truck
  idling at a bay reports ignition, and either way the 30 second rate applies.
- The gap is measured between **event times**, never between insertion times, so a backfill of this
  morning's positions keeps the same rate the live path would have.
- A report the rule skips leaves **no row at all** - not failed, not pending. It is a report the partner
  did not ask for; a row for it would only be refused for breaking the rate.
- The comparison is against the last event already queued for that vehicle, including one queued
  before a backfill's window, so a window that starts seconds after the last live event does not queue
  a second one.

## Switches

| Variable | Default | Meaning |
| --- | --- | --- |
| `ELECTRON_ENABLED` | off (`1` turns it on) | queue rows are written and the worker runs |
| `ELECTRON_DRY_RUN` | **on** (`0` turns it off) | build and log the events, transmit nothing |
| `ELECTRON_API_KEY` | empty | issued by the Electron team; empty is a refusal, not a guess |
| `ELECTRON_BASE_URL` | `https://electronapi.spb.com.sa/avl` | https is enforced except on loopback |
| `ELECTRON_BATCH_MAX` | 1000 | the guide's ceiling |
| `ELECTRON_INTERVAL_MS` | 5000 | how often the worker looks for work |
| `ELECTRON_TIMEOUT_MS` | 15000 | per request |
| `ELECTRON_LOCK_SECONDS` | 120 | how long a claim holds its rows |

## Commands

```bash
# credentials and connectivity (a GET; writes nothing)
node apps/ingest/dist/electron/electron-ping.js --json

# queue the stored positions of the last hours for the forwarded vehicles (24 h is the cap)
node apps/ingest/dist/electron/electron-backfill.js --hours 6 --json

# one worker pass, by hand; dry run is the ELECTRON_DRY_RUN variable, not a flag
ELECTRON_ENABLED=1 ELECTRON_DRY_RUN=1 node apps/ingest/dist/electron/electron-send.js
```

## The queue

`electron_outbox`, one row per position, written in the same transaction as the position itself. The
unique key is `(device_id, ts, fingerprint)` - the position's own identity - so a replay, a backfill
and a live record are one row.

| Status | Meaning |
| --- | --- |
| `pending` | waiting, or waiting for another attempt (`available_at`) |
| `sent` | the partner queued it (202, or 207 with this event accepted) |
| `duplicate` | the partner already had it (409); a success |
| `failed` | refused and not retried (400, 401, or a row that cannot be built) |
| `expired` | older than the guide's 24 hours, so it can never be accepted |
| `dry_run` | built and logged, deliberately not transmitted |

The claim is `FOR UPDATE SKIP LOCKED`, so two workers never take the same row. Retries back off 1, 2,
4, 8, 16, 32 s and then a minute, or as long as `Retry-After` asks when that is longer. 400 and 401 are
never retried: resending the same refused payload is what turns one bad key into a flood. A rotated key
is recovered with `electron-backfill`, not by waiting.

## Before going live

1. `electron-ping` with the real key answers `ok: true` and a provider id.
2. A dry run prints events that match the guide's own example field by field.
3. The first live batch is sent with `ELECTRON_DRY_RUN=0`, and the partner confirms on their side.

Nothing in this repository has ever posted to the partner: the whole path was built and reviewed with
the dry run, on a branch, with local tests only.
