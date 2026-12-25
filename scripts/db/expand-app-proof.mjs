// The rollback the reviewer prefers: keep the new database key, put the previous application release
// back, and prove the older release works against the key it does not know about.
//
// The release used is the expand-compatible one (commit c5089f1, the last commit before the contract
// migration). It fills the fingerprint and writes through `createMany(skipDuplicates)`, so it never
// names a conflict target and cannot care how many columns the primary key has. This proves that
// rather than assuming it: the older build runs against a database built from the current migrations,
// which has the contract key, and two records at the same instant are still stored as two.
//
// Usage: node scripts/db/expand-app-proof.mjs [--release c5089f1]
import { execFileSync, spawn } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';
import { existsSync, rmSync, symlinkSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

// The PostgreSQL server to work on. CI points this at its own service; locally it is the sandbox's.
const base = process.env.PG_BASE_URL ?? 'postgresql://awcit:awcit@localhost:5433';
// It DROP/CREATEs its _test databases: the server itself must be local.
assertTestDatabaseUrl(`${base.replace(/\/$/, '')}/awcit_guard_test`, 'PG_BASE_URL');
const database = 'awcit_expandapp_test';
const release = arg('release', 'c5089f1');
let worktree = '/tmp/awcit-expand-release';
const port = 15041;
const secret = 'expand-release-proof';
const imei = '868000000000001';

const psql = (sql, target = database) =>
  execFileSync('psql', [`${base}/${target}`, '-q', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-F', '\t', '-c', sql], {
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

// A database built only from the committed migrations, so it has the contract key.
execFileSync(
  'psql',
  [
    `${base}/postgres`,
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${database}' AND pid <> pg_backend_pid()`,
  ],
  { stdio: 'pipe' },
);
psql(`DROP DATABASE IF EXISTS ${database}`, 'postgres');
psql(`CREATE DATABASE ${database}`, 'postgres');
execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
  cwd: 'packages/db',
  env: { ...process.env, DATABASE_URL: `${base}/${database}` },
  stdio: 'pipe',
});

const key = psql(
  `SELECT array_to_string(array_agg(a.attname ORDER BY k.ord), ',')
     FROM pg_constraint c
     JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'`,
);

const vehicleId = psql(`INSERT INTO vehicles (name) VALUES ('Expand release proof') RETURNING id`);
psql(`INSERT INTO devices (imei, vehicle_id, enabled) VALUES ('${imei}', '${vehicleId}', true)`);

// The older release, built in its own worktree. Dependencies are shared with the main checkout; the
// application code being tested is the older one.
// --prebuilt points at a worktree that was installed and built on its own: its own npm dependencies,
// its own workspace builds, its own generated Prisma Client. Sharing HEAD's node_modules would leave
// the proof depending on the very client it is meant to be independent of.
const prebuilt = arg('prebuilt', null);
if (!prebuilt) {
  if (existsSync(worktree)) rmSync(worktree, { recursive: true, force: true });
  execFileSync('git', ['worktree', 'add', '--detach', worktree, release], { stdio: 'pipe' });
  symlinkSync(process.cwd() + '/node_modules', `${worktree}/node_modules`);
  execFileSync('npx', ['tsc', '-p', 'apps/ingest/tsconfig.json'], { cwd: worktree, stdio: 'pipe' });
} else {
  worktree = prebuilt;
}
const releaseCommit = execFileSync('git', ['-C', worktree, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const releaseHasContract = execFileSync('git', ['-C', worktree, 'ls-files', 'packages/db/prisma/migrations'], { encoding: 'utf8' })
  .split('\n')
  .some((line) => line.includes('0025_position_identity_contract'));

const app = spawn('node', ['apps/ingest/dist/main.js'], {
  cwd: worktree,
  env: {
    ...process.env,
    DATABASE_URL: `${base}/${database}`,
    INGEST_PORT: '0',
    FORWARD_PORT: String(port),
    FORWARD_SECRET: secret,
    REPLAY_ENABLED: '0',
    // Not a maintenance process: the forward endpoint is exactly what this proof needs. The device
    // listener is on port 0 so it cannot collide with anything.
    LOG_LEVEL: 'error',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let appOut = '';
app.stdout.on('data', (d) => (appOut += d));
app.stderr.on('data', (d) => (appOut += d));

const waitForPort = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/ingest/forward`, { method: 'POST', body: '{}' });
      if (res.status) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const up = await waitForPort();

const post = async (body) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': secret },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.text() };
  } catch (err) {
    return { status: 0, body: String(err) };
  }
};

const record = (ts, lat, lon) => ({
  position: {
    id: 0,
    attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true },
    deviceId: 9,
    protocol: 'teltonika',
    serverTime: ts,
    deviceTime: ts,
    fixTime: ts,
    valid: true,
    latitude: lat,
    longitude: lon,
    altitude: 10,
    speed: 32.39742,
    course: 48,
  },
  device: { id: 9, uniqueId: imei, name: imei },
});

const ts = '2026-12-13T09:00:00.000+00:00';
const posts = [];
posts.push(await post(record(ts, 24.7139022, 46.6756658)));
posts.push(await post(record(ts, 24.7150000, 46.6800000))); // same instant, different record
posts.push(await post(record(ts, 24.7139022, 46.6756658))); // the first one again

const stored = Number(psql(`SELECT count(*) FROM positions`));
const sameInstant = Number(psql(`SELECT count(*) FROM positions WHERE ts = '${ts}'`));
const bothContents = Number(psql(`SELECT count(DISTINCT (lat, lon)) FROM positions WHERE ts = '${ts}'`));

app.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 500));
if (!prebuilt) execFileSync('git', ['worktree', 'remove', '--force', worktree], { stdio: 'pipe' });

const checks = {
  databaseHasContractKey: key === 'device_id,ts,fingerprint',
  releaseIsBeforeTheContract: releaseHasContract === false,
  appStarted: up === true,
  everyPostAccepted: posts.every((p) => p.status === 200 || p.status === 201 || p.status === 204),
  bothSameInstantRecordsStored: sameInstant === 2 && bothContents === 2,
  resendNotStoredTwice: stored === 2,
  appLoggedNoError: !/error|exception/i.test(appOut),
};
const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

process.stdout.write(
  `${JSON.stringify(
    {
      database,
      databaseKey: key,
      releaseCommit,
      releaseHasContractMigration: releaseHasContract,
      posts: posts.map((p) => ({ status: p.status, body: p.body.slice(0, 120) })),
      rowsStored: stored,
      rowsAtOneInstant: sameInstant,
      distinctContentsAtThatInstant: bothContents,
      appOutput: appOut.trim().split('\n').slice(-5),
      checks,
      verdict,
    },
    null,
    2,
  )}\n`,
);
if (verdict !== 'PASS') process.exitCode = 2;
