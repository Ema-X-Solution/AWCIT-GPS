-- Rolling back the contract phase.
--
-- The old key is the narrower one, so this can always be applied: every row that satisfied
-- (device, time, content) satisfies (device, time). What it costs is the guarantee, not data. Two
-- records that share a millisecond would have to collapse into one row for the old key to hold, so
-- this refuses rather than deleting a record to make room: if that situation exists, the rollback is
-- not the operation you want.
DO $$
DECLARE
  pk_cols text[];
  collisions bigint;
BEGIN
  SELECT array_agg(a.attname ORDER BY k.ord)
    INTO pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
   WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'
   GROUP BY c.conname;

  IF pk_cols = ARRAY['device_id', 'ts'] THEN
    RAISE NOTICE 'positions is already on the phase-1 key; nothing to do';
    RETURN;
  END IF;

  SELECT count(*) INTO collisions
    FROM (SELECT device_id, ts FROM positions GROUP BY 1, 2 HAVING count(*) > 1) x;
  IF collisions > 0 THEN
    RAISE EXCEPTION
      'cannot roll back: % (device, time) pair(s) hold more than one record; the narrower key would have to drop one',
      collisions;
  END IF;

  ALTER TABLE positions DROP CONSTRAINT positions_pkey,
    ADD CONSTRAINT positions_pkey PRIMARY KEY (device_id, ts);
  ALTER TABLE positions ALTER COLUMN fingerprint DROP NOT NULL;
END $$;
