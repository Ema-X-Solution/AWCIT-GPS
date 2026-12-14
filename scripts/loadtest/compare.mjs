// Record-level comparison between what Traccar holds and what our database holds.
//
// Equal totals can hide one lost record and one duplicated record cancelling out, so this matches the
// two sides by fingerprint - the identity both paths compute - and reports per device:
// sent by Traccar, stored by us, matched, missing (Traccar has it, we do not), extra (we have it,
// Traccar does not) and the reason for every difference.
//
// Usage: node scripts/loadtest/compare.mjs --from 2026-12-14T21:50:00Z --to 2026-12-14T22:55:00Z
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { positionFingerprint } = require('../../packages/core/dist/index.js');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const from = arg('from');
const to = arg('to');
const token = arg('token', 'local-service-token');
const traccar = arg('traccar', 'http://127.0.0.1:8082');
const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load');

if (!from || !to) {
  console.error('--from and --to are required (ISO instants)');
  process.exit(1);
}

const psql = (sql) => execFileSync('psql', [db, '-t', '-A', '-F', ',', '-c', sql], { encoding: 'utf8' }).trim();

const devices = psql(
  'SELECT traccar_device_id, imei FROM devices WHERE traccar_device_id IS NOT NULL ORDER BY traccar_device_id',
)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [id, imei] = line.split(',');
    return { traccarDeviceId: Number(id), imei };
  });

const totals = { devices: 0, traccar: 0, stored: 0, matched: 0, missing: 0, extra: 0 };
const rows = [];

for (const device of devices) {
  const url = `${traccar}/api/positions?deviceId=${device.traccarDeviceId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    rows.push({ ...device, error: `HTTP ${res.status}` });
    continue;
  }
  const positions = await res.json();
  const theirs = new Map();
  for (const p of positions) {
    const fix = new Date(p.fixTime);
    const dev = new Date(p.deviceTime ?? p.fixTime);
    // The same mapping our forward path uses, so both sides hash to the same string.
    const attributes = {};
    if (typeof p.attributes?.ignition === 'boolean') attributes.ignition = p.attributes.ignition;
    if (typeof p.attributes?.motion === 'boolean') attributes.movement = p.attributes.motion;
    if (typeof p.attributes?.power === 'number') attributes.externalVoltageMv = Math.round(p.attributes.power * 1000);
    if (typeof p.attributes?.battery === 'number') attributes.batteryVoltageMv = Math.round(p.attributes.battery * 1000);
    if (typeof p.attributes?.io113 === 'number') attributes.batteryLevelPct = p.attributes.io113;
    if (typeof p.attributes?.rssi === 'number') attributes.gsmSignal = p.attributes.rssi;
    theirs.set(
      positionFingerprint({
        imei: device.imei,
        deviceTime: dev,
        fixTime: fix,
        latitude: p.latitude,
        longitude: p.longitude,
        speedKmh: p.speed ?? 0,
        attributes,
      }),
      p,
    );
  }

  const ours = new Set(
    psql(
      `SELECT p.fingerprint FROM positions p JOIN devices d ON d.id = p.device_id ` +
        `WHERE d.traccar_device_id = ${device.traccarDeviceId} AND p.ts >= '${from}' AND p.ts <= '${to}'`,
    )
      .split('\n')
      .filter(Boolean),
  );

  let matched = 0;
  const missing = [];
  for (const [fingerprint, p] of theirs) {
    if (ours.has(fingerprint)) matched++;
    else missing.push(p.fixTime);
  }
  const extra = [...ours].filter((f) => !theirs.has(f));

  totals.devices++;
  totals.traccar += theirs.size;
  totals.stored += ours.size;
  totals.matched += matched;
  totals.missing += missing.length;
  totals.extra += extra.length;
  if (missing.length || extra.length) {
    rows.push({
      ...device,
      traccar: theirs.size,
      stored: ours.size,
      matched,
      missing: missing.length,
      extra: extra.length,
      missingAt: missing.slice(0, 3),
    });
  }
}

const differing = rows.filter((r) => r.missing || r.extra || r.error);
console.log(
  JSON.stringify(
    {
      window: { from, to },
      totals,
      devicesWithDifferences: differing.length,
      differences: differing.slice(0, 20),
    },
    null,
    2,
  ),
);
