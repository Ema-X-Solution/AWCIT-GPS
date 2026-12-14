// Record-level comparison of all three legs: what the device sent, what Traccar holds, what our
// database stored.
//
// Every leg is keyed by the same identity - the device and the fix time it put on the wire - so the
// result is set arithmetic on identities, never one total subtracted from another. A total that
// matches can still hide a loss and a duplicate; an identity either appears on a leg or it does not.
//
// Four failure outcomes are kept apart, because each has its own cause and its own fix:
//   missingMapping   our device has no Traccar id, so Traccar could not be asked at all
//   missingInTraccar sent by the device, not held by Traccar
//   missingInUs      held by Traccar, not stored by us
//   queryFailed      Traccar could not be asked, so that device's row is unknown rather than lost
//
// Duplicates are counted per leg, and content mismatches are reported separately: the same identity
// stored by both sides with a different fingerprint is a decoding bug, not a missing record.
//
// Usage:
//   node scripts/loadtest/compare.mjs --samples /tmp/loadtest/run-samples.jsonl \
//     --from ISO --to ISO [--db URL] [--traccar URL] [--token T] [--out FILE]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { positionFingerprint } = require('../../packages/core/dist/index.js');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const samplesPath = arg('samples');
const from = arg('from');
const to = arg('to');
const token = arg('token', 'local-service-token');
const traccar = arg('traccar', 'http://127.0.0.1:8082');
const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load');
const outPath = arg('out', '/tmp/loadtest/compare.md');

if (!from || !to) {
  console.error('--from and --to are required');
  process.exit(1);
}

const psql = (sql) => execFileSync('psql', [db, '-t', '-A', '-F', ',', '-c', sql], { encoding: 'utf8' }).trim();

/** Identity of a record: the device and the instant it reported. */
const key = (imei, tsMs) => `${imei}|${tsMs}`;

const devices = psql(
  'SELECT coalesce(traccar_device_id::text, \'\'), imei FROM devices WHERE imei ~ \'^[0-9]{15}$\' ORDER BY imei',
)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [id, imei] = line.split(',');
    return { traccarDeviceId: id ? Number(id) : null, imei };
  });

// Leg one: what the devices sent. JSON lines from the simulator, or the older "imei,ts,sentAt" CSV.
const sent = new Map();
if (samplesPath) {
  for (const line of readFileSync(samplesPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    if (line.startsWith('{')) {
      const row = JSON.parse(line);
      const k = key(row.imei, row.ts);
      sent.set(k, (sent.get(k) ?? 0) + 1);
    } else {
      const [imei, ts] = line.split(',');
      if (!imei || !ts) continue;
      const k = key(imei, Number(ts));
      sent.set(k, (sent.get(k) ?? 0) + 1);
    }
  }
}

const count = (list) => {
  const map = new Map();
  for (const k of list) map.set(k, (map.get(k) ?? 0) + 1);
  return map;
};

const rows = [];
const totals = {
  devices: devices.length,
  sent: 0,
  inTraccar: 0,
  inUs: 0,
  matchedAllThree: 0,
  missingInTraccar: 0,
  missingInUs: 0,
  extraInUs: 0,
  duplicatedInUs: 0,
  duplicatedInTraccar: 0,
  contentMismatch: 0,
  missingMapping: 0,
  queryFailed: 0,
};

for (const device of devices) {
  const row = {
    imei: device.imei,
    traccarDeviceId: device.traccarDeviceId,
    sent: 0,
    inTraccar: 0,
    inUs: 0,
    matchedAllThree: 0,
    missingInTraccar: 0,
    missingInUs: 0,
    extraInUs: 0,
    duplicatedInUs: 0,
    duplicatedInTraccar: 0,
    contentMismatch: 0,
    missingMapping: 0,
    queryFailed: 0,
    note: '',
  };

  const theirs = new Map();
  const theirFingerprints = new Map();
  let asked = false;
  if (device.traccarDeviceId === null) {
    row.missingMapping = 1;
    row.note = 'no Traccar id: nothing could be asked of Traccar';
    totals.missingMapping++;
  } else {
    const url = `${traccar}/api/positions?deviceId=${device.traccarDeviceId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) {
      row.queryFailed = 1;
      row.note = `Traccar answered ${res.status}: row unknown, not lost`;
      totals.queryFailed++;
    } else {
      asked = true;
      for (const p of await res.json()) {
        const k = key(device.imei, new Date(p.fixTime).getTime());
        theirs.set(k, (theirs.get(k) ?? 0) + 1);
        const attributes = {};
        if (typeof p.attributes?.ignition === 'boolean') attributes.ignition = p.attributes.ignition;
        if (typeof p.attributes?.motion === 'boolean') attributes.movement = p.attributes.motion;
        if (typeof p.attributes?.power === 'number') attributes.externalVoltageMv = Math.round(p.attributes.power * 1000);
        if (typeof p.attributes?.battery === 'number') attributes.batteryVoltageMv = Math.round(p.attributes.battery * 1000);
        if (typeof p.attributes?.io113 === 'number') attributes.batteryLevelPct = p.attributes.io113;
        if (typeof p.attributes?.rssi === 'number') attributes.gsmSignal = p.attributes.rssi;
        theirFingerprints.set(
          k,
          positionFingerprint({
            imei: device.imei,
            deviceTime: new Date(p.deviceTime ?? p.fixTime),
            fixTime: new Date(p.fixTime),
            latitude: p.latitude,
            longitude: p.longitude,
            speedKmh: (p.speed ?? 0) * 1.852,
            attributes,
          }),
        );
      }
      for (const [k, n] of theirs) if (n > 1) row.duplicatedInTraccar += n - 1;
    }
  }

  // Leg three: what we stored, by the same identity, with the fingerprint to compare content.
  const ours = new Map();
  const ourFingerprints = new Map();
  for (const line of psql(
    `SELECT p.ts, p.fingerprint FROM positions p JOIN devices d ON d.id = p.device_id ` +
      `WHERE d.imei = '${device.imei}' AND p.ts >= '${from}' AND p.ts <= '${to}'`,
  )
    .split('\n')
    .filter(Boolean)) {
    const [ts, fingerprint] = line.split(',');
    const k = key(device.imei, new Date(ts).getTime());
    ours.set(k, (ours.get(k) ?? 0) + 1);
    ourFingerprints.set(k, fingerprint);
  }
  for (const [k, n] of ours) if (n > 1) row.duplicatedInUs += n - 1;

  const sentForDevice = new Map();
  for (const [k, n] of sent) if (k.startsWith(`${device.imei}|`)) sentForDevice.set(k, n);
  row.sent = [...sentForDevice.values()].reduce((a, b) => a + b, 0);
  row.inTraccar = [...theirs.values()].reduce((a, b) => a + b, 0);
  row.inUs = [...ours.values()].reduce((a, b) => a + b, 0);

  if (asked) {
    // Sent but not held by Traccar. Only meaningful when Traccar actually answered.
    for (const [k, n] of sentForDevice) {
      const held = theirs.get(k) ?? 0;
      if (held < n) row.missingInTraccar += n - held;
    }
    // Held by Traccar but not stored by us.
    for (const [k, n] of theirs) {
      const have = ours.get(k) ?? 0;
      if (have < n) row.missingInUs += n - have;
      if (have > 0 && ourFingerprints.get(k) !== theirFingerprints.get(k)) row.contentMismatch++;
    }
  }
  // Stored by us but not held by Traccar, or never sent at all.
  for (const [k, n] of ours) {
    const held = theirs.get(k) ?? 0;
    if (held < n) row.extraInUs += n - held;
  }
  // Present on all three legs.
  for (const [k, n] of sentForDevice) {
    const held = theirs.get(k) ?? 0;
    const have = ours.get(k) ?? 0;
    row.matchedAllThree += Math.min(n, held, have);
  }

  totals.sent += row.sent;
  totals.inTraccar += row.inTraccar;
  totals.inUs += row.inUs;
  totals.matchedAllThree += row.matchedAllThree;
  totals.missingInTraccar += row.missingInTraccar;
  totals.missingInUs += row.missingInUs;
  totals.extraInUs += row.extraInUs;
  totals.duplicatedInUs += row.duplicatedInUs;
  totals.duplicatedInTraccar += row.duplicatedInTraccar;
  totals.contentMismatch += row.contentMismatch;
  rows.push(row);
}

const header =
  '| Device | Traccar id | Sent | In Traccar | In our DB | On all three | Missing in Traccar | Missing in us | Extra in us | Duplicated in us | Content mismatch | Missing mapping | Query failed | Note |';
const rule =
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const body = rows.map(
  (r) =>
    `| ${r.imei} | ${r.traccarDeviceId ?? '—'} | ${r.sent} | ${r.inTraccar} | ${r.inUs} | ${r.matchedAllThree} | ${r.missingInTraccar} | ${r.missingInUs} | ${r.extraInUs} | ${r.duplicatedInUs} | ${r.contentMismatch} | ${r.missingMapping} | ${r.queryFailed} | ${r.note || ''} |`,
);
const totalRow = `| **all ${totals.devices}** | | **${totals.sent}** | **${totals.inTraccar}** | **${totals.inUs}** | **${totals.matchedAllThree}** | **${totals.missingInTraccar}** | **${totals.missingInUs}** | **${totals.extraInUs}** | **${totals.duplicatedInUs}** | **${totals.contentMismatch}** | **${totals.missingMapping}** | **${totals.queryFailed}** | |`;

const md = [
  '# Record-level comparison, three legs by identity',
  '',
  `Window ${from} to ${to}. Identity is the device and the fix time; every count is a count of`,
  'identities, so no total is inferred by subtracting one leg from another.',
  '',
  header,
  rule,
  ...body,
  totalRow,
  '',
  'The four failure outcomes are kept apart on purpose: missing mapping (we had no Traccar id to ask',
  'about), missing in Traccar (sent, not held), missing in us (held, not stored by us), query failed',
  '(unknown, not lost). Content mismatch means the identity exists on both sides with a different',
  'fingerprint, which is a decoding difference rather than a missing record.',
  '',
].join('\n');

writeFileSync(outPath, md);
process.stdout.write(`${md}\n`);
process.stdout.write(`${JSON.stringify(totals, null, 2)}\n`);
