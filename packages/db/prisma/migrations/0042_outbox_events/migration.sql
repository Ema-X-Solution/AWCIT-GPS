-- Work that follows a stored position, written in the same transaction as the position itself.
--
-- The forward path used to store a batch and then update vehicle state, announce it and run the trip
-- and alert rules inside the request that was waiting to be acked. At 200 devices on 2026-12-18 that
-- publish step measured p50 13.6 s and p95 56 s, so the ack waited for work that does not have to
-- happen before it. This table is where that work goes: committed with the rows, then claimed by a
-- worker. A crash after the commit loses nothing, because the row is the work.
--
-- `dedupe_key` is the identity of the work rather than of the event: one row per (device, kind, key),
-- so a replayed position or a retried batch cannot enqueue the same work twice.
CREATE TABLE IF NOT EXISTS outbox_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id     uuid NOT NULL,
  vehicle_id    uuid,
  kind          text NOT NULL,
  kind_rank     integer NOT NULL DEFAULT 0,
  deferred_until_link boolean NOT NULL DEFAULT false,
  payload       jsonb NOT NULL,
  dedupe_key    text NOT NULL,
  attempts      integer NOT NULL DEFAULT 0,
  available_at  timestamptz(3) NOT NULL DEFAULT now(),
  locked_until  timestamptz(3),
  processed_at  timestamptz(3),
  last_error    text,
  created_at    timestamptz(3) NOT NULL DEFAULT now()
);

-- The index names are Prisma's own for the datamodel, not names of my choosing: `schema-verify
-- --datamodel-check` compares this migration against the schema, and a hand-written name reads as
-- drift even when the index is the one the model asks for.
--
-- The worker's claim reads by availability; the unique key is what makes the work idempotent; and a
-- device's work is claimed in the order it was written.
CREATE INDEX IF NOT EXISTS outbox_events_available_at_idx ON outbox_events (available_at);
CREATE UNIQUE INDEX IF NOT EXISTS outbox_events_device_id_kind_dedupe_key_key ON outbox_events (device_id, kind, dedupe_key);
CREATE INDEX IF NOT EXISTS outbox_events_device_id_created_at_idx ON outbox_events (device_id, created_at, kind_rank);

-- A per-device lease. `FOR UPDATE SKIP LOCKED` on the events alone cannot stop two workers taking two
-- rows of the same device: the exclusion is a predicate both can pass before either commits. This row
-- is the lock the database enforces.
CREATE TABLE IF NOT EXISTS outbox_device_leases (
  device_id    uuid PRIMARY KEY,
  locked_until timestamptz(3) NOT NULL,
  -- Who holds it. A timestamp alone is not ownership: once another worker takes the device it writes a
  -- new `locked_until`, and the first worker's `locked_until > now()` would then match the second
  -- worker's lease. The token is written by the claim and required by every settle.
  token        uuid NOT NULL DEFAULT gen_random_uuid()
);

-- The claim's own index: it walks a device's pending work in (kind_rank, created_at) order and the
-- anti-join looks up the same key. Without it the claim scanned every pending row: 187 ms for 100 rows.
CREATE INDEX IF NOT EXISTS outbox_events_claim_idx
  ON outbox_events (device_id, kind_rank, created_at, id)
  WHERE processed_at IS NULL;
