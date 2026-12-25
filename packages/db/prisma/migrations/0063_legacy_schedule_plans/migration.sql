-- Legacy schedule rows (saved before 0057) carry no plan, so their next due time was computed by
-- adding one period to the stored instant. After any downtime that instant was still in the past,
-- and the schedule fired again immediately, period after period, until it caught up; a monthly
-- schedule clamped to a short month also drifted (31 Jan -> 28 Feb -> 28 Mar).
--
-- This backfills the plan each such row was implicitly carrying, read out of its stored instant in
-- UTC (the clock those rows ran on). From here the plan rule computes the next occurrence strictly
-- after now, so missed occurrences are skipped rather than replayed, and the day-of-month anchor
-- in the plan survives February's clamp. A row that had already drifted keeps its drifted day:
-- the original anchor is not in the row and cannot be recovered.
--
-- Data only, no schema change. Rollback is setting plan/timezone back to NULL on the rows this
-- touched (repeating rows that had no plan); run_at is not changed by this migration.
UPDATE scheduled_commands
SET plan = CASE recurrence
      WHEN 'hourly' THEN jsonb_build_object('minute', extract(minute FROM run_at AT TIME ZONE 'UTC')::int)
      WHEN 'daily' THEN jsonb_build_object('time', to_char(run_at AT TIME ZONE 'UTC', 'HH24:MI'))
      WHEN 'weekly' THEN jsonb_build_object('days', jsonb_build_array(jsonb_build_object(
        'day', extract(dow FROM run_at AT TIME ZONE 'UTC')::int,
        'time', to_char(run_at AT TIME ZONE 'UTC', 'HH24:MI'))))
      WHEN 'monthly' THEN jsonb_build_object(
        'day', extract(day FROM run_at AT TIME ZONE 'UTC')::int,
        'time', to_char(run_at AT TIME ZONE 'UTC', 'HH24:MI'))
    END,
    timezone = coalesce(timezone, 'UTC')
WHERE plan IS NULL
  AND recurrence IN ('hourly', 'daily', 'weekly', 'monthly');
