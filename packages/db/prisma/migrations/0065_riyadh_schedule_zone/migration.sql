-- The platform's clock is Asia/Riyadh.
--
-- A scheduled command's plan is wall-clock time on the operator's clock, and the operator sits in
-- Riyadh. Rows saved before zones existed were stored as if their clock were UTC (0063 stamped
-- 'UTC' on the ones it recovered a plan for), so a command meant for 08:00 in Riyadh was sent at
-- 11:00 there. This moves every row onto Riyadh while leaving the wall-clock reading the operator
-- typed alone: 08:00 stays 08:00, and the instant it means becomes 05:00Z instead of 08:00Z.
--
-- What changes for an existing row is therefore the real time it fires, not the time it shows:
-- a daily 08:00 row that fired at 11:00 Riyadh now fires at 08:00 Riyadh. The before/after of every
-- row was reviewed before this ran.
--
-- run_at is deliberately not rewritten here. A pending row keeps the instant it was saved with, so
-- it fires once on the old clock; the runner recomputes every later occurrence from the plan in the
-- row's zone (nextDue), so from its second run on it is on Riyadh. Rewriting run_at in SQL would
-- move a command that is already due into the past and fire it immediately, which is worse.
--
-- Data only, no schema change to existing columns. Rollback: set timezone back to 'UTC' where it
-- was 'UTC' and to NULL where it was NULL.
UPDATE "scheduled_commands"
SET "timezone" = 'Asia/Riyadh',
    "updated_at" = now()
WHERE "timezone" IS NULL
   OR "timezone" = 'UTC';

-- New rows get the platform's zone from the database too, so a row inserted by a script that forgot
-- to set it is still on the right clock.
ALTER TABLE "scheduled_commands" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Riyadh';
