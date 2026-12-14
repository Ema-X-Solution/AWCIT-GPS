-- Identity of a position becomes (device, time, fingerprint).
--
-- Why: the primary key (device_id, ts) made the timestamp the identity, so two different records a
-- device sends inside the same millisecond collapsed into one row and the second was silently lost.
-- The fingerprint is the record's content (see packages/core/src/position-identity.ts), so the key
-- now says: the same record delivered twice is one row, two different records are two rows.
--
-- Route: no rebuild. Verified on PostgreSQL 16 against this schema shape (partitioned table, monthly
-- partitions plus a DEFAULT partition):
--   * ADD COLUMN ... NOT NULL DEFAULT is a metadata-only change on PG 11 and later, and it propagates
--     to every partition;
--   * DROP CONSTRAINT / ADD PRIMARY KEY on a partitioned table propagates to the partitions, and the
--     new key includes the partition key (ts), which PostgreSQL requires;
--   * two rows with the same (device_id, ts) and different fingerprints then coexist, which is the
--     whole point.
-- A rebuild (new table, copy every partition, swap names) would rewrite every row and need a second
-- copy of the table on disk. It is not needed, so it is not done.
--
-- The DEFAULT is a constant, so no existing row is rewritten. Existing rows all carry 'legacy', which
-- no application-computed value can equal (a real fingerprint is 64 hex characters). Their identity
-- stays unique because (device_id, ts) was unique before this migration, and they are history:
-- Traccar keeps 24 h, so nothing that old is ever replayed and a legacy row cannot be duplicated.
-- The default is dropped at the end, so every new row must supply its own fingerprint.
--
-- Locking: ACCESS EXCLUSIVE on positions and its partitions for the duration of the two index
-- operations. On the current database (a few thousand rows) that is well under a second; on a large
-- table run it in a window.
--
-- Integrity check, before and after (the number must not change):
--   SELECT count(*) FROM positions;
-- and after, the key must be able to hold two records at one instant:
--   SELECT count(*) FROM (
--     SELECT device_id, ts FROM positions GROUP BY 1, 2 HAVING count(*) > 1
--   ) collisions;
-- (0 today, and it may be > 0 afterwards - that is the fix working, not a fault.)

BEGIN;

-- Guarded so the file can be run twice: a second run is a no-op, not an error. Prisma applies each
-- migration once, but an operator checking the migration by hand must be able to run it again.
ALTER TABLE "positions" ADD COLUMN IF NOT EXISTS "fingerprint" TEXT NOT NULL DEFAULT 'legacy';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'positions' AND c.conname = 'positions_pkey'
      AND pg_get_constraintdef(c.oid) = 'PRIMARY KEY (device_id, ts, fingerprint)'
  ) THEN
    RETURN;
  END IF;
  ALTER TABLE "positions" DROP CONSTRAINT IF EXISTS "positions_pkey";
  ALTER TABLE "positions" ADD CONSTRAINT "positions_pkey" PRIMARY KEY ("device_id", "ts", "fingerprint");
END $$;

ALTER TABLE "positions" ALTER COLUMN "fingerprint" DROP DEFAULT;

COMMIT;
