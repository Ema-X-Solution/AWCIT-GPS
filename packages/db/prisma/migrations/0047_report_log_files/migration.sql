-- The generated file itself, kept beside its line in the log.
--
-- Additive only: two nullable columns on report_logs, a table that is itself new in 0046. A nullable
-- column with no default is a catalogue change in PostgreSQL, so no existing row is rewritten and a
-- line written before this migration simply has no file to hand back. Nothing here touches
-- positions, trips, alerts, vehicles or geofences, and the reports screen works with both columns
-- empty.
ALTER TABLE "report_logs" ADD COLUMN "content_type" TEXT;
ALTER TABLE "report_logs" ADD COLUMN "file_bytes" BYTEA;
