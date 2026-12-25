// Two upgrades that have to work, because they are the two real ones.
//
// A. The expand schema with data in it, upgraded to the contract. This is a normal rollout: phase 1
//    has been running, records have accumulated, and the key changes underneath them. Nothing may be
//    lost and the schema may not need a rebuild of the data.
//
// B. A drifted database: the key is already there, applied by hand, and the migration history does
//    not know about it. This is the state the two local databases were in, and it is the state a
//    machine that was fixed by hand will be in. Deploying must reconcile it - apply the migration,
//    record it, change nothing - rather than fail or duplicate the work.
//
// Both paths check the same three things after the upgrade: the key is the contract key, the rows are
// the rows that were there before (count, content checksum, and a same-instant pair still being two
// rows), and the migration history says the migration ran.
//
// Usage: node scripts/db/upgrade-proof.mjs
import { execFileSync } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

// The PostgreSQL server to work on. CI points this at its own service; locally it is the sandbox's.
const base = process.env.PG_BASE_URL ?? 'postgresql://awcit:awcit@localhost:5433';
// It DROP/CREATEs its _test databases: the server itself must be local.
assertTestDatabaseUrl(`${base.replace(/\/$/, '')}/awcit_guard_test`, 'PG_BASE_URL');
const migrations = 'packages/db/prisma/migrations';
const contractName = '0025_position_identity_contract';

const psql = (database, sql, { stop = true } = {}) =>
  execFileSync('psql', [`${base}/${database}`, '-q', ...(stop ? ['-v', 'ON_ERROR_STOP=1'] : []), '-t', '-A', '-F', '\t', '-c', sql], {
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

const fresh = (database) => {
  execFileSync(
    'psql',
    [`${base}/postgres`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${database}' AND pid <> pg_backend_pid()`],
    { encoding: 'utf8', stdio: 'pipe' },
  );
  psql('postgres', `DROP DATABASE IF EXISTS ${database}`);
  psql('postgres', `CREATE DATABASE ${database}`);
};

const deploy = (database) =>
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: 'packages/db',
    env: { ...process.env, DATABASE_URL: `${base}/${database}` },
    encoding: 'utf8',
    stdio: 'pipe',
  });

const keyShape = (database) => {
  const key = psql(
    database,
    `SELECT array_to_string(array_agg(a.attname ORDER BY k.ord), ',')
       FROM pg_constraint c
       JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'`,
  );
  const nullable = psql(
    database,
    `SELECT is_nullable FROM information_schema.columns WHERE table_name='positions' AND column_name='fingerprint'`,
  );
  return { key, fingerprintNullable: nullable === 'YES' };
};

/** What is in the table, in a form that changes if a row changes: count, and a checksum over content. */
const content = (database) => ({
  rows: Number(psql(database, 'SELECT count(*) FROM positions')),
  checksum: psql(
    database,
    `SELECT coalesce(sum(('x' || substr(md5(device_id::text || ts::text || fingerprint), 1, 12))::bit(48)::bigint), 0) FROM positions`,
  ),
});

const sameInstantRows = (database, ts) => Number(psql(database, `SELECT count(*) FROM positions WHERE ts = '${ts}'`));

const applied = (database) =>
  Number(psql(database, `SELECT count(*) FROM _prisma_migrations WHERE migration_name = '${contractName}' AND finished_at IS NOT NULL`));

const seed = (database, rows) => {
  const vehicleId = psql(database, `INSERT INTO vehicles (name) VALUES ('Upgrade proof') RETURNING id`);
  const deviceId = psql(
    database,
    `INSERT INTO devices (imei, vehicle_id, enabled) VALUES ('867000000000001', '${vehicleId}', true) RETURNING id`,
  );
  psql(
    database,
    `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites, gps_valid, attributes, fingerprint)
     SELECT '${deviceId}', '${vehicleId}', timestamptz '2026-11-01 00:00:00+00' + (i || ' seconds')::interval,
            24.7, 46.6, 32.4, 48, 10, 9, true, '{}'::jsonb, 'seed-' || i
       FROM generate_series(1, ${rows}) i`,
  );
  return { vehicleId, deviceId };
};

const results = {};

// A. Expand schema, with data, upgraded to the contract.
{
  const database = 'awcit_upgrade_test';
  fresh(database);
  deploy(database);
  // Back to the expand schema, and forget that the contract was ever applied: this is the state of a
  // deployment that has been running phase 1.
  execFileSync('psql', [`${base}/${database}`, '-q', '-v', 'ON_ERROR_STOP=1', '-f', `${migrations}/${contractName}/rollback.sql`], { stdio: 'pipe' });
  psql(database, `DELETE FROM _prisma_migrations WHERE migration_name = '${contractName}'`);
  const seeded = seed(database, 20000);
  const before = { shape: keyShape(database), content: content(database), historySaysApplied: applied(database) };

  const started = Date.now();
  deploy(database);
  const ms = Date.now() - started;
  const after = { shape: keyShape(database), content: content(database), historySaysApplied: applied(database) };

  results.expandToContract = {
    database,
    rowsBefore: before.content.rows,
    rowsAfter: after.content.rows,
    keyBefore: before.shape,
    keyAfter: after.shape,
    checksumKept: before.content.checksum === after.content.checksum,
    historyRecorded: before.historySaysApplied === 0 && after.historySaysApplied === 1,
    deployMs: ms,
    seededDevice: seeded.deviceId,
  };
}

// B. Drifted schema: key already there, history does not know, data in it including two records at one
// instant that the contract key is the only reason to keep.
{
  const database = 'awcit_drifted_test';
  fresh(database);
  deploy(database);
  // Now pretend this database was fixed by hand: the schema stays as it is, the history forgets.
  psql(database, `DELETE FROM _prisma_migrations WHERE migration_name = '${contractName}'`);
  const seeded = seed(database, 5000);
  const ts = '2026-11-02 03:00:00.500+00';
  psql(
    database,
    `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites, gps_valid, attributes, fingerprint)
     VALUES ('${seeded.deviceId}', '${seeded.vehicleId}', '${ts}', 24.7, 46.6, 32.4, 48, 10, 9, true, '{}'::jsonb, 'drift-a'),
            ('${seeded.deviceId}', '${seeded.vehicleId}', '${ts}', 24.8, 46.7, 33.4, 49, 11, 9, true, '{}'::jsonb, 'drift-b')`,
  );
  const before = {
    shape: keyShape(database),
    content: content(database),
    historySaysApplied: applied(database),
    sameInstant: sameInstantRows(database, ts),
  };

  let deployError = null;
  const started = Date.now();
  try {
    deploy(database);
  } catch (err) {
    deployError = `${String(err.stdout ?? '')}${String(err.stderr ?? '')}`.trim();
  }
  const ms = Date.now() - started;
  const after = {
    shape: keyShape(database),
    content: content(database),
    historySaysApplied: applied(database),
    sameInstant: sameInstantRows(database, ts),
  };

  results.driftedReconciled = {
    database,
    rowsBefore: before.content.rows,
    rowsAfter: after.content.rows,
    keyBefore: before.shape,
    keyAfter: after.shape,
    checksumKept: before.content.checksum === after.content.checksum,
    historyRecorded: before.historySaysApplied === 0 && after.historySaysApplied === 1,
    sameInstantBefore: before.sameInstant,
    sameInstantAfter: after.sameInstant,
    deployError,
    deployMs: ms,
  };
}

const checks = {
  expandUpgradeKeepsRows:
    results.expandToContract.rowsBefore === results.expandToContract.rowsAfter &&
    results.expandToContract.checksumKept,
  expandUpgradeContractsKey:
    results.expandToContract.keyAfter.key === 'device_id,ts,fingerprint' &&
    results.expandToContract.keyAfter.fingerprintNullable === false &&
    results.expandToContract.keyBefore.key === 'device_id,ts',
  expandUpgradeRecorded: results.expandToContract.historyRecorded,
  driftedUpgradeKeepsRows:
    results.driftedReconciled.rowsBefore === results.driftedReconciled.rowsAfter &&
    results.driftedReconciled.checksumKept,
  driftedUpgradeKeepsBothSameInstantRecords:
    results.driftedReconciled.sameInstantBefore === 2 && results.driftedReconciled.sameInstantAfter === 2,
  driftedUpgradeReconcilesHistory:
    results.driftedReconciled.deployError === null && results.driftedReconciled.historyRecorded,
};
const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

process.stdout.write(`${JSON.stringify({ ...results, checks, verdict }, null, 2)}\n`);
if (verdict !== 'PASS') process.exitCode = 2;
