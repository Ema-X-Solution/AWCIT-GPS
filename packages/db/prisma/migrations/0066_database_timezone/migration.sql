-- The database's own clock, set by SQL rather than by the `db` service's `command` in
-- docker-compose: a changed `command` only takes effect when the container is recreated, and
-- recreating the database container of a live client is an outage this change does not need.
--
-- UTC, and deliberately so. The pg driver adapter sends a JS `Date` as a timestamp *without* a zone,
-- and PostgreSQL reads a bare timestamp in the session's zone: on a session three hours ahead of UTC
-- a value written as 07:00Z is stored as 04:00Z, and reading it back converts the same three hours
-- again, so the process never sees its own mistake while every row in the table is wrong. Measured:
-- the same insert on a UTC session stores 07:00Z, on an Asia/Riyadh session 04:00Z. The platform's
-- calendar is applied where it is meant, explicitly, by the SQL that needs it.
--
-- The database name is read from the connection, so this works for `awcit` on the server and for
-- `awcit_test` in CI. A role without the privilege to alter the database does not fail the deploy:
-- it warns, the deploy continues, and the log says the zone was not set.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
  RAISE NOTICE 'database % now defaults to UTC', current_database();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'could not set the database timezone (insufficient privilege); sessions keep the server default';
END $$;
