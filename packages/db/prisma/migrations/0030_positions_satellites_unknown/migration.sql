-- An unreported satellite count is an unknown, not a zero.
--
-- Every adapter used to be forced to invent a number here, and the Traccar forward invented 0. Its
-- validity rule then read `satellites > 0`, so a protocol that does not report a satellite count lost
-- every record it delivered, and the row it did write said "zero satellites" about a fix that was
-- fine. The column could not say "the protocol did not tell us".
--
-- The value stays what it was: a count when the protocol reported one. Only the constraint changes,
-- so a writer can store NULL for unknown. No row is rewritten, and nothing reads the column as a
-- number of satellites without a null check afterwards.
--
-- Consumers, all of them, and what each does with NULL:
--   - apps/ingest/src/persistence/position-writer.service.ts stores it as given;
--   - apps/ingest/src/adapters/teltonika/codec8.parser.ts always has a count from the record;
--   - apps/ingest/src/forward/traccar-payload.ts stores NULL when the payload carries no `sat`;
--   - the API and the web client do not select this column today, so no response shape changes.
ALTER TABLE positions ALTER COLUMN satellites DROP NOT NULL;

COMMENT ON COLUMN positions.satellites IS
  'Satellites in the fix. NULL when the protocol did not report a count; 0 means the device reported no fix.';
