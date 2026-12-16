-- Where a position came from: a live device connection, or a replay of Traccar's stored history.
--
-- The difference cannot be inferred from the times. A replay of a position that is two minutes old
-- looks exactly like a live device that just reported, and a live device uploading positions an hour
-- old looks exactly like a replay. Anything derived from the gap between the fix time and the receive
-- time is a guess, and this column replaces that guess with the one fact that settles it: which code
-- path wrote the row.
--
-- Existing rows default to 'live'. They were written by the device path before replay was switched on,
-- and replay has never inserted a row it did not find already present (its receipts show duplicates,
-- not inserts). A row whose origin is genuinely unknown would be worse served by a third value nobody
-- can act on.
ALTER TABLE positions ADD COLUMN IF NOT EXISTS record_source text NOT NULL DEFAULT 'live';
ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_record_source_check;
ALTER TABLE positions ADD CONSTRAINT positions_record_source_check
  CHECK (record_source IN ('live', 'replay'));
