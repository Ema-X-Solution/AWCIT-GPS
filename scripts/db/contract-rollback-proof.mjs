// Proof that the contract phase can be applied, rolled back, and applied again while records are
// still arriving, without losing one.
//
// What it does, on a scratch database built from the migrations:
//   1. rolls the key back to the phase-1 shape, so the proof starts where production is;
//   2. starts a writer that inserts continuously, one statement at a time;
//   3. applies the contract migration while the writer runs, then the rollback, then the contract
//      again (which must be a no-op), timing each;
//   4. stops the writer and checks that every insert it reported success for is in the table;
//   5. checks what the new key buys: two different records inside one millisecond are two rows;
//   6. checks that the rollback then refuses rather than dropping one of them.
//
// Usage: node scripts/db/contract-rollback-proof.mjs [--db-name awcit_contract_test]
import { execFileSync, spawn } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const name = arg('db-name', 'awcit_contract_test');
if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error('--db-name must be a local database ending in _test');
// The PostgreSQL server to work on. CI points this at its own service; locally it is the sandbox's.
const base = process.env.PG_BASE_URL ?? 'postgresql://awcit:awcit@localhost:5433';
// It DROP/CREATEs its _test databases: the server itself must be local.
assertTestDatabaseUrl(`${base.replace(/\/$/, '')}/awcit_guard_test`, 'PG_BASE_URL');
const url = `${base}/${name}`;
const migrationDir = resolve('packages/db/prisma/migrations/0025_position_identity_contract');
const contract = readFileSync(`${migrationDir}/migration.sql`, 'utf8');
const rollback = readFileSync(`${migrationDir}/rollback.sql`, 'utf8');

const psql = (database, sql) =>
  execFileSync('psql', [`${base}/${database}`, '-q', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql], {
    encoding: 'utf8',
  }).trim();

const psqlFile = (database, file) =>
  execFileSync('psql', [`${base}/${database}`, '-q', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', file], {
    encoding: 'utf8',
  }).trim();

/** The primary key's columns, in order, and whether fingerprint is nullable. */
const keyShape = (database) => {
  const cols = psql(
    database,
    `SELECT array_to_string(array_agg(a.attname ORDER BY k.ord), ',')
       FROM pg_constraint c
       JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'`,
  );
  const nullable = psql(
    database,
    `SELECT is_nullable FROM information_schema.columns
      WHERE table_name = 'positions' AND column_name = 'fingerprint'`,
  );
  return { key: cols, fingerprintNullable: nullable === 'YES' };
};

const timeIt = (fn) => {
  const started = Date.now();
  const output = fn();
  return { ms: Date.now() - started, output };
};

// A run that died mid-way can leave a writer holding a connection, and then DROP DATABASE fails
// silently and the next run measures a database that still holds the previous run's rows. Drop
// those connections first, and refuse to continue if the database is not actually fresh.
execFileSync(
  'psql',
  [
    `${base}/postgres`,
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
  ],
  { encoding: 'utf8', stdio: 'pipe' },
);
execFileSync('psql', [`${base}/postgres`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE IF EXISTS ${name}`], {
  encoding: 'utf8',
  stdio: 'pipe',
});
execFileSync('psql', [`${base}/postgres`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${name}`], {
  encoding: 'utf8',
  stdio: 'pipe',
});
execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
  cwd: 'packages/db',
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'pipe',
});

const applied = keyShape(name);

// Back to the shape production is on, so the proof starts where a rollout would.
const backToPhase1 = timeIt(() => {
  execFileSync('psql', [`${url}`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', rollback], { encoding: 'utf8' });
});
const phase1 = keyShape(name);

const vehicleId = psql(name, `INSERT INTO vehicles (name) VALUES ('Rollback proof') RETURNING id`);
const deviceId = psql(
  name,
  `INSERT INTO devices (imei, vehicle_id, enabled) VALUES ('869000000000777', '${vehicleId}', true) RETURNING id`,
);

// Optional bulk rows first, so the same proof can be run at a size where the key swap has to build a
// real index rather than an empty one. They are written before the writer starts and are not part of
// its count.
const scaleRows = Number(arg('scale-rows', 0));
if (scaleRows > 0) {
  psql(
    name,
    `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites, gps_valid, attributes, fingerprint)
     -- Far enough in the past that these seconds cannot collide with the writer's, which uses now.
     SELECT '${deviceId}', '${vehicleId}', timestamptz '2025-01-01 00:00:00+00' + (i || ' seconds')::interval,
            24.7, 46.6, 32.4, 48, 10, 9, true, '{}'::jsonb, 'bulk-' || i
       FROM generate_series(1, ${scaleRows}) i`,
  );
}

// The writer: one statement per insert, its own connection each time, so a migration waiting for a
// lock waits for a real transaction rather than for a process that has gone quiet.
const INSERTS = Number(arg('inserts', 400));
// Each insert is timed from this side, so the report can say how long writers were actually held up
// while the key changed, not only how long the statement took to run.
const writer = spawn(
  'sh',
  [
    '-c',
    `i=0; ok=0; fail=0;
     while [ $i -lt ${INSERTS} ]; do
       i=$((i+1));
       ts=$(date -u -d "@$(( $(date +%s) + i ))" '+%Y-%m-%d %H:%M:%S.000+00');
       t0=$(date +%s%N);
       if psql ${url} -q -v ON_ERROR_STOP=1 -c "INSERT INTO positions
            (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites, gps_valid, attributes, fingerprint)
            VALUES ('${deviceId}', '${vehicleId}', '$ts', 24.7, 46.6, 32.4, 48, 10, 9, true, '{}'::jsonb, 'proof-$i')" >/dev/null 2>&1;
       then ok=$((ok+1)); else fail=$((fail+1)); fi;
       t1=$(date +%s%N);
       echo "insert $(( (t1-t0)/1000000 ))";
       sleep 0.02;
     done;
     echo "ok=$ok fail=$fail"`,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let writerOut = '';
writer.stdout.on('data', (d) => (writerOut += d));
// Captured at spawn, not when we get round to waiting: a short run can finish before the listener is
// attached, and then the await below never settles. That is how this failed with --inserts 20.
const writerExited = new Promise((resolve) => writer.on('exit', resolve));

// Let the writer get going before the key changes under it.
await new Promise((r) => setTimeout(r, 1500));
const duringWrite = psql(name, 'SELECT count(*) FROM positions');

const contractRun = timeIt(() => execFileSync('psql', [`${url}`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', contract], { encoding: 'utf8' }));
const afterContract = keyShape(name);
const rollbackRun = timeIt(() => execFileSync('psql', [`${url}`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', rollback], { encoding: 'utf8' }));
const afterRollback = keyShape(name);
const contractAgain = timeIt(() =>
  execFileSync('psql', [`${url}`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', contract], { encoding: 'utf8' }),
);
const finalShape = keyShape(name);

await writerExited;
const [ok, fail] = writerOut.trim().split('\n').pop().replace('ok=', '').split(' fail=').map(Number);
const insertMs = writerOut
  .split('\n')
  .filter((l) => l.startsWith('insert '))
  .map((l) => Number(l.slice(7)))
  .sort((a, b) => a - b);
const percentile = (p) => (insertMs.length ? insertMs[Math.min(insertMs.length - 1, Math.floor(insertMs.length * p))] : null);
const stored = Number(psql(name, `SELECT count(*) FROM positions`));
const proofRows = Number(psql(name, `SELECT count(*) FROM positions WHERE fingerprint LIKE 'proof-%'`));

// What the new key is for: two different records inside one millisecond.
psql(
  name,
  `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites, gps_valid, attributes, fingerprint)
   VALUES ('${deviceId}', '${vehicleId}', '2026-12-15 04:00:00.500+00', 24.7, 46.6, 32.4, 48, 10, 9, true, '{}'::jsonb, 'same-ms-a'),
          ('${deviceId}', '${vehicleId}', '2026-12-15 04:00:00.500+00', 24.8, 46.7, 33.4, 49, 11, 9, true, '{}'::jsonb, 'same-ms-b')`,
);
const sameMillisecond = Number(
  psql(name, `SELECT count(*) FROM positions WHERE ts = '2026-12-15 04:00:00.500+00'`),
);

// And the rollback guard: it must refuse rather than delete one of them.
let rollbackRefused = null;
try {
  execFileSync('psql', [`${url}`, '-q', '-v', 'ON_ERROR_STOP=1', '-c', rollback], { encoding: 'utf8', stdio: 'pipe' });
  rollbackRefused = false;
} catch (err) {
  rollbackRefused = /cannot roll back/.test(String(err.stderr ?? ''));
}
const afterRefusal = Number(psql(name, `SELECT count(*) FROM positions WHERE ts = '2026-12-15 04:00:00.500+00'`));

// Across the whole operation: nothing lost, nothing stored twice. The only (device, time) pair with
// two rows is the deliberate one above.
const expectedRows = ok + scaleRows + 2;
const duplicateFingerprints = Number(
  psql(name, `SELECT count(*) FROM (SELECT fingerprint FROM positions GROUP BY 1 HAVING count(*) > 1) x`),
);
const rowsPresent = Number(psql(name, `SELECT count(*) FROM positions`));
const proofRowsPresent = Number(psql(name, `SELECT count(*) FROM positions WHERE fingerprint LIKE 'proof-%'`));

const checks = {
  migrationsProduceContractKey: applied.key === 'device_id,ts,fingerprint' && !applied.fingerprintNullable,
  rollbackRestoresPhase1Key: phase1.key === 'device_id,ts' && phase1.fingerprintNullable,
  contractAppliedUnderWrites: afterContract.key === 'device_id,ts,fingerprint' && !afterContract.fingerprintNullable,
  rollbackAppliedUnderWrites: afterRollback.key === 'device_id,ts' && afterRollback.fingerprintNullable,
  secondContractIsNoOp: finalShape.key === 'device_id,ts,fingerprint' && !finalShape.fingerprintNullable,
  writerNeverFailed: fail === 0 && ok === INSERTS,
  // Counted before the same-millisecond pair is inserted, so the two are not expected here.
  everyInsertStored: stored === ok + scaleRows && proofRows === ok,
  noRecordMissing: rowsPresent === expectedRows && proofRowsPresent === ok,
  noDuplicateRecord: duplicateFingerprints === 0,
  twoRecordsInOneMillisecond: sameMillisecond === 2,
  rollbackRefusesRatherThanDrop: rollbackRefused === true && afterRefusal === 2,
};
const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

process.stdout.write(
  `${JSON.stringify(
    {
      database: name,
      builtFrom: 'packages/db/prisma/migrations',
      insertsAttempted: INSERTS,
      writer: { ok, fail },
      storedRows: stored,
      rowsAtEnd: rowsPresent,
      expectedRows,
      duplicateFingerprints,
      insertLatencyMs: { count: insertMs.length, median: percentile(0.5), p95: percentile(0.95), max: insertMs[insertMs.length - 1] },
      bulkRowsBeforeWriter: scaleRows,
      rowsAlreadyThereWhenContractStarted: Number(duringWrite),
      timings: {
        backToPhase1Ms: backToPhase1.ms,
        contractMs: contractRun.ms,
        rollbackMs: rollbackRun.ms,
        secondContractMs: contractAgain.ms,
      },
      shapes: { applied, phase1, afterContract, afterRollback, final: finalShape },
      sameMillisecondRows: sameMillisecond,
      checks,
      verdict,
    },
    null,
    2,
  )}\n`,
);
if (verdict !== 'PASS') process.exitCode = 2;
