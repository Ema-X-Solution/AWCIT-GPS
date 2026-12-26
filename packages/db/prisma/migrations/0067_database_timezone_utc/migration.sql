-- 0066 first set this database's default to Asia/Riyadh, on the theory that the platform's calendar
-- could be carried by the session. It cannot: the driver sends a JS `Date` as a bare timestamp and
-- the session's zone decides how it is stored, so a Riyadh session wrote every `Date` three hours
-- into the past. This puts any database that already ran 0066 back on UTC. Idempotent, and safe on a
-- database that never ran it.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
  RAISE NOTICE 'database % defaults to UTC', current_database();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'could not set the database timezone (insufficient privilege); sessions keep the server default';
END $$;
