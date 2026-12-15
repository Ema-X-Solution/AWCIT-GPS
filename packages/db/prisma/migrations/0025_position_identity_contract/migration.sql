-- Phase 2 of the identity change: the fingerprint becomes the record's identity in the key.
--
-- Phase 1 added the column and every write path fills it. This is the contract: the column can no
-- longer be missing, and two different records inside one millisecond stay two records, because the
-- key is (device, time, content) rather than (device, time).
--
-- Two things make it safe to run:
--   - it does nothing on a database that already has this key, so running it twice is harmless and a
--     database that was contracted by hand is not broken by it;
--   - it refuses to run while any row has no fingerprint. A missing fingerprint is a write path that
--     skipped it, and inventing a value would hide exactly the bug this change is meant to expose.
--     The check is a single scan of an existing index-less column, done once, before any lock is
--     taken on the key.
--
-- No table rebuild and no row rewrite: positions is partitioned by time, so a primary key has to
-- include the partition column, and both the old and the new key do. The change is a constraint swap.
DO $$
DECLARE
  pk_name text;
  pk_cols text[];
  missing bigint;
BEGIN
  SELECT c.conname, array_agg(a.attname ORDER BY k.ord)
    INTO pk_name, pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
   WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'
   GROUP BY c.conname;

  IF pk_cols = ARRAY['device_id', 'ts', 'fingerprint'] THEN
    RAISE NOTICE 'positions already keyed by (device_id, ts, fingerprint); nothing to do';
    RETURN;
  END IF;
  IF pk_cols <> ARRAY['device_id', 'ts'] THEN
    RAISE EXCEPTION 'positions has an unexpected primary key (%); expected (device_id, ts)', pk_cols;
  END IF;

  SELECT count(*) INTO missing FROM positions WHERE fingerprint IS NULL;
  IF missing > 0 THEN
    RAISE EXCEPTION
      'positions has % row(s) with no fingerprint; every write path must fill it before the key can include it',
      missing;
  END IF;

  ALTER TABLE positions ALTER COLUMN fingerprint SET NOT NULL;
  EXECUTE format('ALTER TABLE positions DROP CONSTRAINT %I', pk_name);
  ALTER TABLE positions ADD CONSTRAINT positions_pkey PRIMARY KEY (device_id, ts, fingerprint);
END $$;
