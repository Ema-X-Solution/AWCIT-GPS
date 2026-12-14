// Three-way record comparison: what the simulator sent, what Traccar holds, what our database stored.
//
// Comparing Traccar against our database alone cannot tell a record we lost from one Traccar never
// received, so the simulator's own log is the third side.
//
// Counting is by frequency, not by set membership: a record stored twice must show as a duplicate,
// and a Set would hide exactly that.
//
// Every device appears in the table, including the ones that matched perfectly and the ones with no
// Traccar link, so a clean row is evidence rather than an omission.
//
// Usage: node scripts/loadtest/compare.mjs --samples /tmp/loadtest/run-samples.csv --from ISO --to ISO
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

const devices = psql(
  'SELECT coalesce(traccar_device_id::text, \'\'), imei FROM devices WHERE imei LIKE \'86000000000%\' ORDER BY imei',
)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [id, imei] = line.split(',');
    return { traccarDeviceId: id ? Number(id) : null, imei };
  });

// The simulator's log: one line per record it sent, "imei,fixTimeMs,sentAtMs".
const sent = new Map();
if (samplesPath) {
  for (const line of readFileSync(samplesPath, 'utf8').split('\n')) {
    const [imei, ts] = line.split(',');
    if (!imei || !ts) continue;
    if (!sent.has(imei)) sent.set(imei, []);
    sent.get(imei).push(Number(ts));
  }
  for (const list of sent.values()) list.sort((a, b) => a - b);
}

const count = (list) => {
  const map = new Map();
  for (const key of list) map.set(key, (map.get(key) ?? 0) + 1);
  return map;
};

const rows = [];
// Four separate outcomes, because they have four different causes and four different fixes:
//   missingMapping  - our device has no Traccar id, so nothing could be asked of Traccar at all
//   missingInTraccar- the record was sent and Traccar does not hold it (a Traccar-side loss)
//   missingInUs     - Traccar holds it and our database does not (our loss, or a replay that has not run)
//   queryFailed     - Traccar could not be asked, so the row is unknown rather than lost
const totals = {
  devices: devices.length,
  sent: 0,
  inTraccar: 0,
  inUs: 0,
  matched: 0,
  missingInTraccar: 0,
  missingInUs: 0,
  extraInUs: 0,
  duplicatedInUs: 0,
  duplicatedInTraccar: 0,
  missingMapping: 0,
  queryFailed: 0,
};

for (const device of devices) {
  const row = {
    imei: device.imei,
    traccarDeviceId: device.traccarDeviceId,
    sent: sent.get(device.imei)?.length ?? 0,
    inTraccar: 0,
    inUs: 0,
    matched: 0,
    missingInTraccar: 0,
    missingInUs: 0,
    extraInUs: 0,
    duplicatedInUs: 0,
    duplicatedInTraccar: 0,
    missingMapping: 0,
    queryFailed: 0,
    note: '',
  };

  // What Traccar holds, by fingerprint, with frequencies.
  const theirs = new Map();
  let asked = false;
  if (device.traccarDeviceId === null) {
    // Not a loss and not a match: we cannot ask Traccar about a device it has no id for. Counted on
    // its own so it is never read as either.
    row.note = 'no Traccar id: missing mapping, nothing could be asked of Traccar';
    row.missingMapping = 1;
    totals.missingMapping++;
  } else {
    const url = `${traccar}/api/positions?deviceId=${device.traccarDeviceId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) {
      row.note = `Traccar answered ${res.status}: query failed, row unknown`;
      row.queryFailed = 1;
      totals.queryFailed++;
    } else {
      asked = true;
      const positions = await res.json();
      const fingerprints = [];
      for (const p of positions) {
        const attributes = {};
        if (typeof p.attributes?.ignition === 'boolean') attributes.ignition = p.attributes.ignition;
        if (typeof p.attributes?.motion === 'boolean') attributes.movement = p.attributes.motion;
        if (typeof p.attributes?.power === 'number') attributes.externalVoltageMv = Math.round(p.attributes.power * 1000);
        if (typeof p.attributes?.battery === 'number') attributes.batteryVoltageMv = Math.round(p.attributes.battery * 1000);
        if (typeof p.attributes?.io113 === 'number') attributes.batteryLevelPct = p.attributes.io113;
        if (typeof p.attributes?.rssi === 'number') attributes.gsmSignal = p.attributes.rssi;
        fingerprints.push(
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
      for (const [key, n] of count(fingerprints)) {
        theirs.set(key, n);
        if (n > 1) row.duplicatedInTraccar += n - 1;
      }
    }
  }

  // What we hold, by fingerprint, with frequencies.
  const ours = count(
    psql(
      `SELECT p.fingerprint FROM positions p JOIN devices d ON d.id = p.device_id ` +
        `WHERE d.imei = '${device.imei}' AND p.ts >= '${from}' AND p.ts <= '${to}'`,
    )
      .split('\n')
      .filter(Boolean),
  );
  for (const [key, n] of ours) if (n > 1) row.duplicatedInUs += n - 1;

  let missingInUs = 0;
  let matched = 0;
  for (const [key, n] of theirs) {
    const have = ours.get(key) ?? 0;
    matched += Math.min(n, have);
    if (have < n) missingInUs += n - have;
  }
  let extraInUs = 0;
  for (const [key, n] of ours) {
    const have = theirs.get(key) ?? 0;
    if (have < n) extraInUs += n - have;
  }

  row.inTraccar = [...theirs.values()].reduce((a, b) => a + b, 0);
  row.inUs = [...ours.values()].reduce((a, b) => a + b, 0);
  row.matched = matched;
  row.missingInUs = missingInUs;
  row.extraInUs = extraInUs;
  // What the simulator sent that Traccar never stored. Only meaningful when Traccar was actually
  // asked and answered: an unmapped device or a failed query would otherwise show up as a Traccar
  // loss, which is a different problem with a different fix.
  if (row.sent > 0 && asked) {
    const traccarTimes = new Set();
    for (const ts of theirs.keys()) traccarTimes.add(ts);
    // Timestamp-level comparison is only possible when the fingerprints line up, so a shortfall in
    // Traccar is reported as a count and not attributed to a specific record.
    row.missingInTraccar = Math.max(0, row.sent - row.inTraccar);
  }

  totals.sent += row.sent;
  totals.inTraccar += row.inTraccar;
  totals.inUs += row.inUs;
  totals.matched += row.matched;
  totals.missingInTraccar += row.missingInTraccar;
  totals.missingInUs += row.missingInUs;
  totals.extraInUs += row.extraInUs;
  totals.duplicatedInUs += row.duplicatedInUs;
  totals.duplicatedInTraccar += row.duplicatedInTraccar;
  rows.push(row);
}

const header =
  '| Device | Traccar id | Sent | In Traccar | In our DB | Matched | Missing in Traccar | Missing in us | Extra in us | Duplicated in us | Missing mapping | Query failed | Note |';
const rule = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const body = rows.map(
  (r) =>
    `| ${r.imei} | ${r.traccarDeviceId ?? '—'} | ${r.sent} | ${r.inTraccar} | ${r.inUs} | ${r.matched} | ${r.missingInTraccar} | ${r.missingInUs} | ${r.extraInUs} | ${r.duplicatedInUs} | ${r.missingMapping} | ${r.queryFailed} | ${r.note || ''} |`,
);
const totalRow = `| **all ${totals.devices}** | | **${totals.sent}** | **${totals.inTraccar}** | **${totals.inUs}** | **${totals.matched}** | **${totals.missingInTraccar}** | **${totals.missingInUs}** | **${totals.extraInUs}** | **${totals.duplicatedInUs}** | **${totals.missingMapping}** | **${totals.queryFailed}** | |`;

const md = [
  '# Record-level comparison',
  '',
  `Window ${from} to ${to}. Counting is by frequency, so a record stored twice shows as a duplicate.`,
  '',
  header,
  rule,
  ...body,
  totalRow,
  '',
  'Missing in Traccar is a count only: a record that Traccar never stored cannot be attributed to a',
  'specific row without its fingerprint, so it is reported as a shortfall against what the simulator sent.',
  '',
  'The four failure outcomes are kept apart: missing mapping (we had no Traccar id to ask about),',
  'missing in Traccar (sent, not held), missing in us (held, not stored by us), query failed (unknown).',
  '',
].join('\n');

writeFileSync(outPath, md);
process.stdout.write(`${md}\n`);
process.stdout.write(`${JSON.stringify(totals, null, 2)}\n`);
