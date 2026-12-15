-- A record that arrives late is not expired data.
--
-- Retention compares a row's own time (ts) with a cutoff. A device that has been offline uploads its
-- buffered history with timestamps that may already be past that cutoff, and the row was deleted
-- seconds after it arrived, because nothing distinguished "old data we chose not to keep" from "data
-- that just arrived and has never been delivered anywhere else".
--
-- This adds a grace window on arrival: a row is only deleted once it is past the cutoff AND it has
-- been here longer than the grace. A partition that still holds a late arrival is not dropped; its
-- expired rows are deleted individually instead, and the partition goes on the next run after the
-- grace has passed.
--
-- The one-argument form keeps working, so an older caller cannot lose the guard.
CREATE OR REPLACE FUNCTION drop_expired_positions(retention_months int, grace_days int DEFAULT 7)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
  cutoff timestamptz := (date_trunc('month', now() AT TIME ZONE 'UTC')
                         - make_interval(months => retention_months)) AT TIME ZONE 'UTC';
  grace timestamptz := now() - make_interval(days => grace_days);
  late bigint;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c
    JOIN pg_inherits i ON i.inhrelid = c.oid
    JOIN pg_class p ON p.oid = i.inhparent AND p.relname = 'positions'
    WHERE c.relname ~ '^positions_[0-9]{4}_[0-9]{2}$'
  LOOP
    IF to_date(substring(r.relname from 11), 'YYYY_MM') < date_trunc('month', cutoff)::date THEN
      -- The partition is past the cutoff. Drop it only if nothing inside it arrived recently.
      EXECUTE format('SELECT count(*) FROM %I WHERE received_at >= $1', r.relname) INTO late USING grace;
      IF late = 0 THEN
        EXECUTE format('DROP TABLE %I', r.relname);
      ELSE
        EXECUTE format('DELETE FROM %I WHERE ts < $1 AND received_at < $2', r.relname)
          USING cutoff, grace;
      END IF;
    END IF;
  END LOOP;
  DELETE FROM positions_default
   WHERE ts < cutoff AND received_at < grace;
END $$;

COMMENT ON FUNCTION drop_expired_positions(int, int) IS
  'Deletes positions past the retention window, but never a row that arrived inside the grace window.';
