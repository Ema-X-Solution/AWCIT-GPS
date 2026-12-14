-- Phase 1 of the identity change: the column exists and every write path fills it.
--
-- It is NULLABLE and NOT in the primary key yet, so this migration is deployable on its own: the
-- current code keeps writing rows exactly as before, and the new code adds the fingerprint beside
-- them. Making it NOT NULL and moving it into the key is phase 2, and it can only run once this is
-- live and every path writes it.
--
-- No default and no backfill here on purpose: a default would hide a path that forgot to compute it,
-- and a backfill would rewrite every row for nothing.
ALTER TABLE "positions" ADD COLUMN "fingerprint" TEXT;
