-- Where a position came from: a live device connection, or a replay of Traccar's stored history.
--
-- The difference cannot be inferred from the times. A replay of a position that is two minutes old
-- looks exactly like a live device that just reported, and a live device uploading positions an hour
-- old looks exactly like a replay. Anything derived from the gap between the fix time and the receive
-- time is a guess, and this column replaces that guess with the one fact that settles it: which code
-- path wrote the row.
--
-- Rows that already exist are `unknown`, not `live`: nobody recorded where they came from, and calling
-- them live would be the same guess in a new column. A device's first live contact is recorded when a
-- live record actually arrives, in `live_received_at`.
ALTER TABLE positions ADD COLUMN IF NOT EXISTS record_source text NOT NULL DEFAULT 'unknown';
ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_record_source_check;
ALTER TABLE positions ADD CONSTRAINT positions_record_source_check
  CHECK (record_source IN ('live', 'replay', 'unknown'));

-- When a live connection delivered this row. Kept apart from `received_at` because the two can differ:
-- a row first written by replay and later confirmed by a live connection keeps its original receive
-- time, and this column is the evidence that a device was actually connected, and when.
ALTER TABLE positions ADD COLUMN IF NOT EXISTS live_received_at timestamptz(3);
