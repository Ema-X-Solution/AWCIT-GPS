-- A repair is a session, not a permanent position.
--
-- Repair exists to re-verify a range independently of anything a previous run believed. Persisting
-- its position across runs defeats that: a second repair would trust the first one and read nothing.
-- The session id is generated per repair invocation, so passes of the same repair resume, and a new
-- repair always re-verifies.
ALTER TABLE "device_replay_state" ADD COLUMN "repair_session" TEXT;
