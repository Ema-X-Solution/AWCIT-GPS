// The guard every destructive script shares.
//
// Several scripts under scripts/ truncate or delete from `positions` (and devices, trips, alerts)
// because that is what a bench, a load test or a migration proof needs. Pointed at the wrong
// database by a copied URL, the same line erases production history. So before any of them touches
// a database, the URL has to prove it is disposable: a local PostgreSQL whose database name ends
// in `_test`, with no query parameters that could redirect it (the same rule
// scripts/check-test-db.cjs applies to the integration suites).
//
// This is deliberately not bypassable by an environment flag: a script that truly needs a
// production database is an operational tool, not a test script, and does not belong behind this
// guard (scripts/db/traccar-retention.mjs is that kind of tool and does not import this).

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Throws unless `url` is a local PostgreSQL URL naming a disposable `_test` database. */
export function assertTestDatabaseUrl(url, label = 'database URL') {
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error(`${label} is not a valid URL; refusing to run a destructive script against it.`);
  }
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !LOCAL_HOSTS.has(target.hostname) ||
    target.search ||
    !/^\/\w+_test$/.test(target.pathname)
  ) {
    throw new Error(
      `${label} must point at a local PostgreSQL database whose name ends in _test ` +
        `(got host "${target.hostname}", database "${target.pathname.slice(1)}"). ` +
        'This script deletes rows; it will not run against anything else.',
    );
  }
  return url;
}
