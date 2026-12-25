// The v2 fingerprint migration, end to end, against a real database.
//
// What this proves, and nothing more: on rows written by the code that is in production now (v1
// identities, both precisions, plus a legacy row and a pair that v2 would collapse into one), the pass
// classifies every row exactly once, writes only what it can prove, refuses to merge the pair, archives
// what it rewrote, and puts every value back on rollback.
//
// It runs the command the operator runs, not a copy of its logic. The database is wiped first: the pass
// scans every position, so the counts are only meaningful on a database this test owns. That is also why
// `test:scripts` runs one test file at a time: compare.test.mjs writes rows into the same positions table,
// and a file running beside this one moves the counts between two reads of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertTestDatabaseUrl } from '../../lib/test-db-guard.mjs';

// Resolved from this file, so the test runs from any checkout: three levels up is the repository root.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const DB = process.env.AWCIT_TEST_DATABASE_URL ?? 'postgresql://awcit:awcit@localhost:5433/awcit_test';
// This suite deletes positions/devices: refuse anything but a local _test database,
// even when the URL arrived through the environment.
assertTestDatabaseUrl(DB, 'AWCIT_TEST_DATABASE_URL');
process.env.DATABASE_URL = DB;

const { createPrisma } = require('@awcit/db');
const { positionFingerprint, positionFingerprintV2, previousPositionFingerprint } = require('@awcit/core');

const prisma = createPrisma();
const IMEI = '860000000000991';

const T = (minute) => new Date(Date.UTC(2026, 11, 20, 10, minute, 0, 0));

/** The attributes the device socket stores. */
const socketAttributes = (over = {}) => ({
  eventIoId: 239,
  io_113: 85,
  io_239: 1,
  io_240: 1,
  io_66: 12400,
  io_67: 4100,
  batteryLevelPct: 85,
  batteryVoltageMv: 4100,
  externalVoltageMv: 12400,
  ignition: true,
  movement: true,
  ...over,
});

/** The attributes the Traccar forward stores for the same record. */
const forwardAttributes = (over = {}) => ({
  batteryLevelPct: 85,
  batteryVoltageMv: 4100,
  externalVoltageMv: 12400,
  gsmSignal: 4,
  ignition: true,
  movement: true,
  ...over,
});

const identityOf = (ts, attributes) => ({
  imei: IMEI,
  deviceTime: ts,
  fixTime: ts,
  latitude: 24.7139022,
  longitude: 46.6756658,
  speedKmh: 60,
  attributes,
});

const run = (args) => {
  try {
    return JSON.parse(execFileSync(process.execPath, ['scripts/db/refingerprint.mjs', ...args], {
      encoding: 'utf8',
      cwd: repoRoot,
      maxBuffer: 1 << 26,
    }));
  } catch (error) {
    // The command exits non-zero when its own accounting does not balance, and still prints the report.
    if (error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
};

let device;
let vehicle;
let runId;

test.before(async () => {
  await prisma.$executeRawUnsafe('DELETE FROM positions');
  await prisma.$executeRawUnsafe('DELETE FROM traccar_receipts');
  await prisma.device.deleteMany({ where: { imei: IMEI } });
  vehicle = await prisma.vehicle.create({ data: { name: 'Refingerprint v2 truck', plate: 'REFP 02' } });
  const row = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id } });
  device = row.id;

  const insert = (ts, attributes, fingerprint, deviceTime = null) => prisma.position.create({
    data: {
      deviceId: device,
      vehicleId: vehicle.id,
      ts,
      lat: 24.7139022,
      lon: 46.6756658,
      speedKmh: 60,
      heading: 90,
      altitude: 10,
      satellites: 9,
      gpsValid: true,
      attributes,
      fingerprint,
      deviceTime,
    },
  });

  // A row the socket wrote, at the seven-decimal precision the current v1 function produces.
  await insert(T(1), socketAttributes(), positionFingerprint(identityOf(T(1), socketAttributes())));
  // A row written before the coordinate precision was unified.
  await insert(T(2), socketAttributes(), previousPositionFingerprint(identityOf(T(2), socketAttributes())));
  // The duplicate pair: the same record written once by the socket and once by the forwarder, which
  // v2 recognises as one identity. The pass must not merge them.
  await insert(T(3), socketAttributes(), positionFingerprint(identityOf(T(3), socketAttributes())));
  await insert(T(3), forwardAttributes(), positionFingerprint(identityOf(T(3), forwardAttributes())));
  // A row that is already at the v2 target.
  await insert(T(4), socketAttributes(), positionFingerprintV2(identityOf(T(4), socketAttributes())), T(4));
  // A row from before identities existed at all.
  await insert(T(5), socketAttributes(), 'legacy');
});

test.after(async () => {
  await prisma.$executeRawUnsafe('DELETE FROM positions');
  await prisma.device.deleteMany({ where: { imei: IMEI } });
  if (vehicle) await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
  await prisma.$disconnect();
});

test('a dry run classifies every row and writes nothing', async () => {
  const before = await prisma.position.count();
  const report = run(['--db', DB]);
  assert.equal(report.mode.startsWith('dry-run'), true);
  assert.equal(report.written, 0);
  assert.equal(report.scanned, before);
  assert.equal(report.classes.v1SevenDecimal, 3, 'two plain v1 rows and the socket half of the pair');
  assert.equal(report.classes.v1SixDecimal, 1);
  assert.equal(report.classes.atTarget, 1);
  assert.equal(report.classes.legacy, 1);
  assert.equal(report.conflict, 2, 'both halves of the duplicate pair are stopped');
  assert.equal(report.accounting.classesBalance, true);
  assert.equal(report.accounting.convertibleMatches, true);
  assert.equal(report.accounting.toWriteMatches, true);
  assert.equal(await prisma.position.count(), before, 'a dry run changes no row');
});

test('the write phase rewrites only what it can prove, and archives it', async () => {
  const report = run(['--db', DB, '--apply']);
  runId = report.runId;
  assert.equal(report.written, report.toWrite);
  assert.equal(report.accounting.writeMatches, true);
  assert.equal(report.accounting.unexplainedRefusals, 0);
  // Three rows converted: the two v1 rows and the legacy row. The pair is left alone.
  assert.equal(report.written, 3);

  const rows = await prisma.position.findMany({ where: { deviceId: device }, orderBy: { ts: 'asc' } });
  assert.equal(rows.length, 6, 'nothing was deleted');
  const atThird = rows.filter((r) => r.ts.getTime() === T(3).getTime());
  assert.equal(atThird.length, 2, 'the duplicate pair is still two rows');
  for (const row of atThird) assert.equal(row.fingerprint.startsWith('v2:'), false);
  for (const ts of [T(1), T(2)]) {
    const row = rows.find((r) => r.ts.getTime() === ts.getTime());
    assert.equal(row.fingerprint.startsWith('v2:'), true, `row at ${ts.toISOString()} was converted`);
    assert.equal(row.fingerprint, positionFingerprintV2(identityOf(ts, row.attributes)));
  }
  // A legacy row has no time source of its own and no Traccar proof here, so it keeps the v2 hash
  // under the unverified prefix: the same statement the v1 pass made about such a row, in v2 terms.
  const legacyRow = rows.find((r) => r.ts.getTime() === T(5).getTime());
  assert.equal(legacyRow.fingerprint, `unverified:v1:${positionFingerprintV2(identityOf(T(5), legacyRow.attributes))}`);
  assert.equal(report.identitiesCreatedUnverified, 1);
  const archived = await prisma.$queryRawUnsafe(
    'SELECT count(*)::int AS n FROM position_fingerprint_archive WHERE run_id = $1', runId,
  );
  assert.equal(Number(archived[0].n), 3, 'every rewritten row has its original value archived');
});

test('a second pass finds nothing left to do', async () => {
  const report = run(['--db', DB]);
  assert.equal(report.classes.atTarget, 3);
  assert.equal(report.classes.unverified, 1, 'the legacy row is at its v2 identity, under the unverified prefix');
  // The pair is still classified as v1 rows, and still stopped as a conflict: a second pass does not
  // decide for a person that two rows are one record.
  assert.equal(report.classes.v1SevenDecimal, 2);
  assert.equal(report.classes.v1SixDecimal, undefined);
  assert.equal(report.classes.legacy, undefined);
  assert.equal(report.conflict, 2);
  assert.equal(report.toWrite, 0);
});

test('the rollback puts every original value back', async () => {
  const report = run(['--db', DB, '--rollback', runId]);
  assert.equal(report.restored, 3);
  assert.equal(report.unmatched, 0);

  const rows = await prisma.position.findMany({ where: { deviceId: device }, orderBy: { ts: 'asc' } });
  const first = rows.find((r) => r.ts.getTime() === T(1).getTime());
  assert.equal(first.fingerprint, positionFingerprint(identityOf(T(1), socketAttributes())));
  const second = rows.find((r) => r.ts.getTime() === T(2).getTime());
  assert.equal(second.fingerprint, previousPositionFingerprint(identityOf(T(2), socketAttributes())));
  const legacy = rows.find((r) => r.ts.getTime() === T(5).getTime());
  assert.equal(legacy.fingerprint, 'legacy');
});
