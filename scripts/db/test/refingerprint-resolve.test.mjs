// The resolve phase against a work table built by hand.
//
// Real data cannot construct two candidates claiming one target: equal targets imply equal content at
// the hash's precision, which implies equal stored values, which the primary key forbids. So the
// multi-party rule is exercised here, on the same statements the command runs, with the work table
// standing in for the identity function. This is not evidence that the branch works on real data; it
// is evidence that the statements mark every party when two rows do claim one target.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertTestDatabaseUrl } from '../../lib/test-db-guard.mjs';

// Resolved from this file, so the test runs from any checkout: three levels up is the repository root.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://awcit:awcit@localhost:5433/awcit_refp_contract_test';
// Cleanup deletes a device's positions: refuse anything but a local _test database.
assertTestDatabaseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
const { createPrisma } = require('@awcit/db');
const { CONTENT_HASH, resolveVerdicts } = await import('../lib/refingerprint-resolve.mjs');

const prisma = createPrisma();
const WORK = 'position_refingerprint_resolve_test';
const RUN = 'resolve-test';
const TS = '2099-01-01T00:00:00.000Z';
const TS2 = '2099-01-01T00:01:00.000Z';
const TARGET = 'f'.repeat(64);

let device;
const cleanup = async () => {
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${WORK}`);
  if (device) await prisma.$executeRawUnsafe(`DELETE FROM positions WHERE device_id = $1`, device);
};
const setup = async () => {
  await cleanup();
  const [row] = await prisma.$queryRawUnsafe(`SELECT id FROM devices ORDER BY imei LIMIT 1`);
  device = row.id;
  await prisma.$executeRawUnsafe(`CREATE TABLE ${WORK} (
    run_id text NOT NULL, id bigserial PRIMARY KEY, device_id uuid NOT NULL, ts timestamptz(3) NOT NULL,
    fingerprint text, class text, target text, verdict text, proof text, mismatch text,
    content_hash text, visits integer NOT NULL DEFAULT 0,
    device_time timestamptz(3), fix_time timestamptz(3))`);
};
/** A position the pass could have queued, and the work row that points at it. */
const position = async (ts, stored, lat = 24.7, lon = 46.6) => {
  const [{ vehicle_id: vehicle }] = await prisma.$queryRawUnsafe(
    `SELECT vehicle_id FROM devices WHERE id = $1`, device,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
       gps_valid, attributes, received_at, fingerprint, traccar_position_id, device_time)
     VALUES ($1, $2, $3, $4, $5, 50, 0, 0, 9, true, '{}'::jsonb, now(), $6, null, null)`,
    device, vehicle, ts, lat, lon, stored,
  );
};
/** Queue the row the classify phase would have queued for that position, content hash and all. */
const queue = async (ts, stored, target) => {
  const [row] = await prisma.$queryRawUnsafe(
    `INSERT INTO ${WORK} (run_id, device_id, ts, fingerprint, class, target, content_hash)
     SELECT $1, p.device_id, p.ts, p.fingerprint, 'sixDecimal', $2, ${CONTENT_HASH('p')}
       FROM positions p WHERE p.device_id = $3 AND p.ts = $4 AND p.fingerprint = $5
     RETURNING id`, RUN, target, device, ts, stored,
  );
  return Number(row.id);
};
const verdictOf = async (id) => {
  const [row] = await prisma.$queryRawUnsafe(`SELECT verdict FROM ${WORK} WHERE id = $1`, id);
  return row.verdict;
};

test('two candidates claiming one target are both stopped', async () => {
  await setup();
  // One legacy-shaped row and one six-decimal row of the same record, both resolving to one target.
  await position(TS, 'stored-one');
  await position(TS, 'stored-two');
  const first = await queue(TS, 'stored-one', TARGET);
  const second = await queue(TS, 'stored-two', TARGET);
  const conflicts = await resolveVerdicts(prisma, WORK, RUN, CONTENT_HASH);
  assert.equal(await verdictOf(first), 'conflict');
  assert.equal(await verdictOf(second), 'conflict');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].parties, 2);
  await cleanup();
});

test('a target already held at that instant is stopped, and a free one converts', async () => {
  await setup();
  const [{ vehicle_id: vehicle }] = await prisma.$queryRawUnsafe(`SELECT vehicle_id FROM devices WHERE id = $1`, device);
  await position(TS, TARGET);
  await position(TS, 'stored-three');
  await position(TS2, 'stored-four');
  const taken = await queue(TS, 'stored-three', TARGET);
  const free = await queue(TS2, 'stored-four', 'e'.repeat(64));
  const conflicts = await resolveVerdicts(prisma, WORK, RUN, CONTENT_HASH);
  assert.equal(await verdictOf(taken), 'conflict');
  assert.equal(await verdictOf(free), 'convert');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].parties, 1);
  await cleanup();
});

test('a row whose content moved under the snapshot is not written over', async () => {
  await setup();
  const [{ vehicle_id: vehicle }] = await prisma.$queryRawUnsafe(`SELECT vehicle_id FROM devices WHERE id = $1`, device);
  await position(TS, 'stored-five');
  const id = await queue(TS, 'stored-five', TARGET);
  // The content moves under the snapshot: same identity, different position.
  await prisma.$executeRawUnsafe(
    `UPDATE positions SET lat = lat + 0.001 WHERE device_id = $1 AND ts = $2 AND fingerprint = 'stored-five'`,
    device, TS,
  );
  await resolveVerdicts(prisma, WORK, RUN, CONTENT_HASH);
  assert.equal(await verdictOf(id), 'changed');
  await cleanup();
});

test('a row already written by an earlier segment of the run is done, not a conflict', async () => {
  await setup();
  const [{ vehicle_id: vehicle }] = await prisma.$queryRawUnsafe(`SELECT vehicle_id FROM devices WHERE id = $1`, device);
  await position(TS, 'the-snapshot-value');
  const id = await queue(TS, 'the-snapshot-value', TARGET);
  // An earlier segment wrote the target: the stored value is no longer the snapshot.
  await prisma.$executeRawUnsafe(
    `UPDATE positions SET fingerprint = $1 WHERE device_id = $2 AND ts = $3 AND fingerprint = 'the-snapshot-value'`,
    TARGET, device, TS,
  );
  const conflicts = await resolveVerdicts(prisma, WORK, RUN, CONTENT_HASH);
  assert.equal(await verdictOf(id), 'done');
  assert.equal(conflicts.length, 0);
  await cleanup();
});

test.after(async () => {
  await cleanup();
  await prisma.$disconnect();
});
