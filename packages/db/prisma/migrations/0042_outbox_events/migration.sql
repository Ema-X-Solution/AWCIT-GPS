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
  payload       jsonb NOT NULL,
  dedupe_key    text NOT NULL,
  attempts      integer NOT NULL DEFAULT 0,
  available_at  timestamptz(3) NOT NULL DEFAULT now(),
  locked_until  timestamptz(3),
  processed_at  timestamptz(3),
  last_error    text,
  created_at    timestamptz(3) NOT NULL DEFAULT now()
);

-- The worker's claim reads by availability; the unique key is what makes the work idempotent.
CREATE INDEX IF NOT EXISTS outbox_events_available_at_idx ON outbox_events (available_at) WHERE processed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS outbox_events_device_kind_key_idx ON outbox_events (device_id, kind, dedupe_key);
-- A device's work is handled in the order it was written, so the claim orders by these.
CREATE INDEX IF NOT EXISTS outbox_events_device_created_idx ON outbox_events (device_id, created_at);
