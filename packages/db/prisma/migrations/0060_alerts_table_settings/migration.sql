-- The events table's settings, saved per user: which columns show and in what order, the default
-- sort, and the rows per page. Additive only: a row written before this migration keeps `{}`, which
-- the api reads as the six columns, newest first, twenty rows.
ALTER TABLE "user_preferences" ADD COLUMN "alerts_table" JSONB NOT NULL DEFAULT '{}';
