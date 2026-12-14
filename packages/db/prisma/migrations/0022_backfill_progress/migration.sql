-- A backfill needs its own progress.
--
-- It is given a window to recover, and it must be resumable across runs: with one set of columns it
-- would either have to move the periodic replay's cursor (wrong - that cursor is the steady-state
-- position, not the operator's window) or start the window again on every pass (worse - the devices
-- at the front of the queue are re-read forever and the ones behind them never move).
ALTER TABLE "device_replay_state" ADD COLUMN "backfill_from" TIMESTAMPTZ(3);
ALTER TABLE "device_replay_state" ADD COLUMN "backfill_to" TIMESTAMPTZ(3);
CREATE INDEX "device_replay_state_backfill_to_idx" ON "device_replay_state" ("backfill_to");
