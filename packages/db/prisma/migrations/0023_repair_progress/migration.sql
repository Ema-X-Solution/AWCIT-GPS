-- Repair needs a traversal of its own.
--
-- It ignores what the periodic replay and the backfill think they have done, but it still has to
-- survive its own record budget: a repair that reads four devices and stops must continue at the
-- fifth next time, not start again at the first. Separate columns keep the three operations' progress
-- from ever being read as each other's.
ALTER TABLE "device_replay_state" ADD COLUMN "repair_from" TIMESTAMPTZ(3);
ALTER TABLE "device_replay_state" ADD COLUMN "repair_to" TIMESTAMPTZ(3);
