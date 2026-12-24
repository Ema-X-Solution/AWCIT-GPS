// The route classifier: what it decides, what it refuses to decide, and what --apply may write.
//
// Two rules the command has to keep, and both are cheap to get wrong:
//   - a missing argument is a missing argument, not the next flag. Reading `argv[indexOf('--db') + 1]`
//     turned a dry run into one that pointed DATABASE_URL at "--apply";
//   - a route is a decision and a Traccar binding is a pairing with another system. --apply writes the
//     first; the second only moves with --apply-bindings, and only after Traccar has been read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const DB = process.env.AWCIT_TEST_DATABASE_URL ?? 'postgresql://awcit:awcit@localhost:5433/awcit_test';
process.env.DATABASE_URL = DB;

const { createPrisma } = require('@awcit/db');
const { classify, applyVerdicts } = await import('../lib/classify-plan.mjs');

const script = path.join(repoRoot, 'scripts/db/classify-device-routes.mjs');
const run = (args, env = {}) => {
  const merged = { ...process.env, ...env };
  if (env.DATABASE_URL === null) delete merged.DATABASE_URL;
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', env: merged, stdio: 'pipe' });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
};

const prisma = createPrisma();
const IMEI = '860000000000921';
const GATEWAY = '860000000000922';
const UNDECIDED = '860000000000923';
const STALE = '860000000000924';
const created = [];

test('a missing --db is refused instead of being read as the next flag', () => {
  // No --db and no DATABASE_URL: the point is that the flag is not invented out of the next argument.
  const res = run(['--apply'], { DATABASE_URL: null });
  assert.equal(res.code, 2);
  assert.match(res.stderr, /--db <url> is required/);
});

test('--apply refuses to run without Traccar to check against', () => {
  const res = run(['--db', DB, '--apply']);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /--apply needs --traccar-db/);
});

test('--apply-bindings means nothing without --apply', () => {
  const res = run(['--db', DB, '--apply-bindings', '--traccar-db', DB]);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /only means something with --apply/);
});

test('the verdicts: gateway from Traccar, undecided for the rest', () => {
  // Since 2026-12-22 Teltonika is a gateway protocol, so the classifier asks Traccar about it like
  // any other: no device there means no verdict, never a route invented from the protocol alone.
  const noTraccarRow = classify({ protocol: 'teltonika', imei: IMEI, traccarDeviceId: 5 }, new Map());
  assert.equal(noTraccarRow.route, null);
  assert.equal(noTraccarRow.verdict, 'undecided');
  assert.match(noTraccarRow.reason, /gateway protocol/);

  const linked = classify({ protocol: 'teltonika', imei: IMEI, traccarDeviceId: null }, new Map([[IMEI, 31]]));
  assert.equal(linked.route, 'gateway');
  assert.equal(linked.setTraccarId, 31);
  assert.equal(linked.setTraccarUniqueId, IMEI);

  const gt06 = classify({ protocol: 'gt06', imei: GATEWAY, traccarDeviceId: null }, new Map([[GATEWAY, 12]]));
  assert.equal(gt06.route, 'gateway');
  assert.equal(gt06.setTraccarId, 12);

  assert.equal(classify({ protocol: 'gt06', imei: UNDECIDED, traccarDeviceId: null }, new Map()).verdict, 'undecided');
  assert.equal(classify({ protocol: 'nope', imei: UNDECIDED, traccarDeviceId: null }, new Map()).verdict, 'undecided');
  assert.equal(
    classify({ protocol: 'gt06', imei: GATEWAY, traccarDeviceId: 99 }, new Map([[GATEWAY, 12]])).verdict,
    'undecided',
    'a stored id that disagrees with Traccar is a question, not a route',
  );
});

test('--apply writes the route only; a binding moves only with --apply-bindings', async () => {
  for (const imei of [IMEI, GATEWAY, UNDECIDED, STALE]) {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei } } });
    await prisma.device.deleteMany({ where: { imei } });
  }
  for (const [imei, protocol, traccarDeviceId] of [
    [IMEI, 'teltonika', 5],
    [GATEWAY, 'gt06', null],
    [UNDECIDED, 'gt06', null],
    [STALE, 'teltonika', 6],
  ]) {
    const d = await prisma.device.create({ data: { imei, protocol, route: 'direct', traccarDeviceId } });
    created.push(d.id);
  }

  const rows = [
    { id: created[0], imei: IMEI, protocol: 'teltonika', routeNow: 'direct', traccarDeviceId: 5, traccarUniqueId: null, route: 'direct', verdict: 'direct', clearTraccarId: 5 },
    { id: created[1], imei: GATEWAY, protocol: 'gt06', routeNow: 'direct', traccarDeviceId: null, traccarUniqueId: null, route: 'gateway', verdict: 'gateway', setTraccarId: 12, setTraccarUniqueId: GATEWAY },
    { id: created[2], imei: UNDECIDED, protocol: 'gt06', routeNow: 'direct', traccarDeviceId: null, traccarUniqueId: null, route: null, verdict: 'undecided' },
  ];

  const routeOnly = await applyVerdicts(prisma, rows, { bindings: false });
  assert.equal(routeOnly.applied, 2, JSON.stringify(routeOnly));
  assert.equal(routeOnly.bindingsApplied, 0);
  const afterRoute = await prisma.device.findUniqueOrThrow({ where: { id: created[1] } });
  assert.equal(afterRoute.route, 'gateway');
  assert.equal(afterRoute.traccarDeviceId, null, 'the pairing did not move with the route');
  const teltonikaAfterRoute = await prisma.device.findUniqueOrThrow({ where: { id: created[0] } });
  assert.equal(teltonikaAfterRoute.traccarDeviceId, 5, 'a stale id is not cleared implicitly');

  // The verdicts are recomputed against the devices as they are now: the guard above refuses a row
  // whose route moved since it was read, which is exactly what happened to the gateway row.
  const rowsAfterRoutes = await Promise.all(rows.map(async (r) => {
    const now = await prisma.device.findUniqueOrThrow({ where: { id: r.id } });
    return { ...r, routeNow: now.route, traccarDeviceId: now.traccarDeviceId ?? null, traccarUniqueId: now.traccarUniqueId ?? null };
  }));
  const withBindings = await applyVerdicts(prisma, rowsAfterRoutes, { bindings: true });
  assert.equal(withBindings.bindingsApplied, 2);
  const bound = await prisma.device.findUniqueOrThrow({ where: { id: created[1] } });
  assert.equal(bound.traccarDeviceId, 12);
  const cleared = await prisma.device.findUniqueOrThrow({ where: { id: created[0] } });
  assert.equal(cleared.traccarDeviceId, null);
});

test('a device that changed between the check and the write is skipped', async () => {
  const rows = [
    { id: created[3], imei: STALE, protocol: 'teltonika', routeNow: 'direct', traccarDeviceId: 6, traccarUniqueId: null, route: 'gateway', verdict: 'gateway' },
  ];
  // Someone bound it to a different Traccar device after the verdict was computed.
  await prisma.device.update({ where: { id: created[3] }, data: { traccarDeviceId: 77 } });
  const outcome = await applyVerdicts(prisma, rows, { bindings: true });
  assert.equal(outcome.applied, 0);
  assert.deepEqual(outcome.skipped, [{ imei: STALE, why: 'changed since the check' }]);
  const device = await prisma.device.findUniqueOrThrow({ where: { id: created[3] } });
  assert.equal(device.route, 'direct');
  assert.equal(device.traccarDeviceId, 77);
});

test.after(async () => {
  for (const id of created) {
    await prisma.deviceIdentifier.deleteMany({ where: { deviceId: id } });
    await prisma.device.deleteMany({ where: { id } });
  }
  await prisma.$disconnect();
});
