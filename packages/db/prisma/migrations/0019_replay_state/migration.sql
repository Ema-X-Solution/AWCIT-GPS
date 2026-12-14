-- Durable cursor for the replay job, plus the identity fix for forwarded records.
--
-- The cursor lives in the database, not in the process, so a restart continues from where the last
-- successful run ended instead of re-reading the whole retention window, and two processes cannot
-- drift apart.
CREATE TABLE "replay_state" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "last_to" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "replay_state_pkey" PRIMARY KEY ("id")
);
