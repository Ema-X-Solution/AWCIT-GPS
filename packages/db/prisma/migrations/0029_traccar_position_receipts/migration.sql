-- A positive receipt for every Traccar position we have stored, so Traccar's buffer can be trimmed
-- without guessing.
--
-- Traccar's retention used to delete by fix time alone: `DELETE FROM tc_positions WHERE fixtime <
-- now() - interval '1 day'`. That is wrong in two directions. A device that comes back after an
-- outage uploads buffered history whose fix times are already old, and the row was deleted seconds
-- after it arrived, before our replay had read it. And a row our pipeline refused stayed in the
-- buffer forever, looking like a copy we still held.
--
-- The cursor in device_replay_state is not a receipt either: it records how far a device was read,
-- and a duplicate write leaves no row to prove the record was seen. So each stored or proven-duplicate
-- Traccar position gets its own row here, written in the same transaction as the positions insert.
--
-- What the retention job may delete from Traccar: only a position that has a receipt here, whose
-- fix time is older than the window AND whose server time is older than the window. The server time
-- is what protects late arrivals - Traccar stamps it when the row lands, so buffered history is
-- never deleted on the strength of its own old fix time.
CREATE TABLE "traccar_receipts" (
    "device_id" UUID NOT NULL,
    "traccar_position_id" BIGINT NOT NULL,
    -- The record's own instant, as Traccar stored it.
    "fixtime" TIMESTAMPTZ(3) NOT NULL,
    -- When Traccar stored it. NULL only for rows written before this table existed.
    "servertime" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "traccar_receipts_pkey" PRIMARY KEY ("device_id", "traccar_position_id")
);

-- The retention job asks "receipts older than X", so the age columns are the ones to index.
CREATE INDEX "traccar_receipts_fixtime_idx" ON "traccar_receipts" ("fixtime");
CREATE INDEX "traccar_receipts_servertime_idx" ON "traccar_receipts" ("servertime");

ALTER TABLE "traccar_receipts" ADD CONSTRAINT "traccar_receipts_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
