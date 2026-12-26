-- The database's own clock.
--
-- `timezone` decides what `now()::date`, `CURRENT_DATE` and `date_trunc('day', now())` mean, and a
-- session inherits it. It is set here, by SQL, and not by the `db` service's `command` in
-- docker-compose: a changed `command` only takes effect when the container is recreated, and
-- recreating the database container of a live client is an outage this change does not need. This
-- applies to every new session the moment the migration runs, and to nothing that is already open.
--
-- The database name is read from the connection, so this works for `awcit` on the server and for
-- `awcit_test` in CI. A role without the privilege to alter the database does not fail the deploy:
-- it warns, the deploy continues, and the log says the zone was not set.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Asia/Riyadh');
  RAISE NOTICE 'database % now defaults to Asia/Riyadh', current_database();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'could not set the database timezone (insufficient privilege); sessions keep the server default';
END $$;
