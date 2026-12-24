-- Forwarding our positions to Electron AVL (PB), decided by vehicle group.
--
-- Which vehicles reach the partner is a property of the group they are in, not of each car: a group
-- carries the entity it belongs to («الجهة/الشركة») and a switch that turns reporting on for every
-- vehicle in it. A car added to a switched-on group starts reporting, a car taken out of it stops, and
-- nobody marks cars one by one - which is the whole point, because the fleet list changes far more
-- often than the decision to report it.
--
-- Two additive changes to existing tables (a nullable label and a boolean that defaults to off), plus
-- the queue below. No row of `vehicles` or `vehicle_groups` is rewritten, and a deployment that runs
-- this migration before anyone switches a group on forwards nothing.
--
-- `vehicles.electron_unit_id` is the one per-car exception: the identifier the partner knows that car
-- by. It is nullable and falls back to the device's IMEI, so a fleet needs no per-car work at all, and
-- a car whose unit id differs from its IMEI is still one row of data.

ALTER TABLE vehicle_groups ADD COLUMN IF NOT EXISTS entity text;
ALTER TABLE vehicle_groups ADD COLUMN IF NOT EXISTS electron_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS electron_unit_id text;

-- The switch is read on every stored position, and only a handful of groups are ever on.
CREATE INDEX IF NOT EXISTS vehicle_groups_electron_enabled_idx
  ON vehicle_groups (id) WHERE electron_enabled;

-- The queue: one row per position that has to reach Electron, written in the same transaction as the
-- position itself so a stored position can never be missing from the queue and a queued event can
-- never describe a position that was rolled back.
--
-- The unique key is the position's own identity (device, time, content fingerprint), so a replay, a
-- backfill run and a live record of the same position are one row - which is what makes "no
-- duplicates" a property of the database rather than of the worker's memory.
--
-- `device_id` is the identifier Electron receives (our device IMEI as text), not the internal uuid:
-- the queue is the Electron-side record of what was sent, and their key is the IMEI. `unit_id` is
-- resolved when the row is written and frozen there, so a later rename does not rewrite an event that
-- was already queued.
CREATE TABLE IF NOT EXISTS electron_outbox (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id         text NOT NULL,
  ts                timestamptz(3) NOT NULL,
  fingerprint       text NOT NULL,
  vehicle_id        uuid,
  unit_id           text NOT NULL,
  -- pending | sent | duplicate | failed | expired | dry_run
  status            text NOT NULL DEFAULT 'pending',
  attempts          integer NOT NULL DEFAULT 0,
  available_at      timestamptz(3) NOT NULL DEFAULT now(),
  locked_until      timestamptz(3),
  processed_at      timestamptz(3),
  http_status       integer,
  last_error        text,
  electron_event_id text,
  created_at        timestamptz(3) NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS electron_outbox_device_id_ts_fingerprint_key
  ON electron_outbox (device_id, ts, fingerprint);

-- The claim walks the queue in event order, so the index carries the order the send uses.
CREATE INDEX IF NOT EXISTS electron_outbox_claim_idx
  ON electron_outbox (ts, id)
  WHERE status = 'pending';

-- The expiry sweep and the operator's view both read by status.
CREATE INDEX IF NOT EXISTS electron_outbox_status_ts_idx ON electron_outbox (status, ts);
