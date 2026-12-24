-- «إضافة الجدول الزمني»: the five rules the reference offers, and the zone they mean.
--
-- `run_at` stays the next instant a schedule is due; what a rule needs beyond that instant is the time
-- block the operator picked (a minute of the hour, a time of day, a weekday set, a day of the month) and
-- the zone those wall-clock times belong to. A schedule meant for 08:00 in Riyadh must not fire at 08:00
-- UTC, and the api runs on UTC.
--
-- Additive only: two nullable columns, one default and one data rename. Rollback is dropping the columns
-- and setting the default back to 'once'.
ALTER TABLE scheduled_commands ADD COLUMN IF NOT EXISTS plan jsonb;
ALTER TABLE scheduled_commands ADD COLUMN IF NOT EXISTS timezone text;

-- A schedule that names no rule is «الوقت بالضبط» now, not a repeat.
ALTER TABLE scheduled_commands ALTER COLUMN recurrence SET DEFAULT 'exact';

-- Rows saved before the five rules say `once`, which meant one run at the stored instant - exactly what
-- «الوقت بالضبط» means. The value is renamed here so the table speaks one language; the code still reads
-- `once` as `exact`, for a row that arrives from a backup taken before this migration.
UPDATE scheduled_commands SET recurrence = 'exact' WHERE recurrence = 'once';
