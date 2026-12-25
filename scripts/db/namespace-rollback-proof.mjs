// What the previous release does when it meets an unverified:v1 identity.
//
// The release before this branch computes a verified fingerprint and recognises a duplicate only by
// 'legacy' or by the six-decimal value. It knows nothing about the prefix, so it cannot tell that an
// unverified row is the same record. This runs that release's own built application against a database
// that holds one, sends the record it describes, and reports what the database ends up with. It does
// not assert that the outcome is safe: it measures it, because the answer depends on the key.
//
//   node scripts/db/namespace-rollback-proof.mjs --db postgresql://.../awcit --prebuilt /tmp/iso-c5089f1 --imei ...
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

const require = createRequire(import.meta.url);
const { positionFingerprint, unverifiedFingerprint } = require('@awcit/core');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const db = arg('db');
const worktree = arg('prebuilt');
if (!db || !worktree) throw new Error('--db and --prebuilt are required');
// It deletes and inserts a position: only a disposable local _test database may be named.
assertTestDatabaseUrl(db, '--db');
const port = Number(arg('port', '15055'));
const secret = 'rollback-proof-secret';
const imei = arg('imei');
if (!imei) throw new Error('--imei is required');

const psql = (sql) => execFileSync('psql', [db, '-t', '-A', '-c', sql], { encoding: 'utf8' }).trim();

const keyKind = psql(`SELECT CASE WHEN (SELECT count(*) FROM unnest(c.conkey) k WHERE k IS NOT NULL) = 3
  THEN 'contract' ELSE 'expand' END FROM pg_constraint c
   WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'`);
const hasDeviceTime = psql(`SELECT count(*) FROM information_schema.columns
  WHERE table_name='positions' AND column_name='device_time'`) === '1';

const ts = arg('ts', '2026-12-13T09:00:00.000Z');
// The arriving record's device time can differ from the assumption the stored row made while the fix
// time and every other part of the content stay the same. That is the case where the arriving record
// is genuinely a different identity, not a resend of the stored one.
const deviceShiftMs = Number(arg('device-shift-ms', '0'));
const lat = 24.7139022;
const lon = 46.6756658;
const attributes = { ignition: true, movement: true, externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 85 };
const content = { imei, deviceTime: new Date(ts), fixTime: new Date(ts), latitude: lat, longitude: lon, speedKmh: 60, attributes };
const arrivingDeviceTime = new Date(new Date(ts).getTime() + deviceShiftMs).toISOString();
const verified = positionFingerprint(content);
const [device, vehicle] = psql(`SELECT d.id || ' ' || coalesce(d.vehicle_id::text, '') FROM devices d WHERE d.imei = '${imei}'`).split(' ');

psql(`DELETE FROM positions WHERE device_id = '${device}' AND ts = '${ts}'`);
psql(`INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
        gps_valid, attributes, received_at, fingerprint, traccar_position_id${hasDeviceTime ? ', device_time' : ''})
      VALUES ('${device}', ${vehicle ? `'${vehicle}'` : 'null'}, '${ts}', ${lat}, ${lon}, 60, 0, 0, 9, true,
        '${JSON.stringify(attributes)}'::jsonb, now(), '${unverifiedFingerprint(verified)}', null${hasDeviceTime ? ', null' : ''})`);

const body = {
  position: {
    id: 0, deviceId: 9, protocol: 'teltonika', valid: true,
    deviceTime: arrivingDeviceTime, fixTime: ts, serverTime: ts,
    latitude: lat, longitude: lon, altitude: 10, speed: 60 / 1.852, course: 48,
    attributes: { sat: 9, ignition: true, motion: true, power: 12.4, battery: 4.1, io113: 85 },
  },
  device: { id: 9, uniqueId: imei, name: imei },
};

const app = spawn('node', ['apps/ingest/dist/main.js'], {
  cwd: worktree,
  env: { ...process.env, DATABASE_URL: db, INGEST_PORT: '0', FORWARD_PORT: String(port),
    FORWARD_SECRET: secret, REPLAY_ENABLED: '0', LOG_LEVEL: 'error' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
app.stdout.on('data', () => {});
app.stderr.on('data', () => {});
const up = async () => {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/ingest/forward`, { method: 'POST', body: '{}' });
      if (res.status) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const ready = await up();
let answer = null;
if (ready) {
  const res = await fetch(`http://127.0.0.1:${port}/ingest/forward`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': secret },
    body: JSON.stringify(body),
  });
  answer = await res.text();
}
app.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 400));

const rows = psql(`SELECT left(fingerprint, 14) || '/' || coalesce(traccar_position_id::text, 'none')
  FROM positions WHERE device_id = '${device}' AND ts = '${ts}' ORDER BY fingerprint`).split('\n').filter(Boolean);
const verifiedRows = rows.filter((r) => r.startsWith(verified.slice(0, 14))).length;

// Judge by what the arriving record was, not by the row count. A resend that is not stored again is
// correct; a record with a different identity that is not stored is a loss; two rows for one identity
// is a duplicate. The earlier version called every single-row result a loss, which reported the right
// behaviour as a defect.
const resend = deviceShiftMs === 0;
let verdict;
if (!ready) verdict = 'the release did not start';
else if (resend) {
  verdict = rows.length === 1 && verifiedRows === 0
    ? 'correct: the resend was recognised and not stored twice'
    : `wrong: a resend should not create a row, and ${verifiedRows} verified row(s) exist`;
} else if (rows.length === 2) verdict = 'correct: the record is a different identity and both are kept';
else if (rows.length === 1 && verifiedRows === 0) {
  verdict = 'loss: the record is a different identity and it was not stored';
} else verdict = `unexpected: ${rows.length} row(s) at that instant, ${verifiedRows} of them verified`;

process.stdout.write(`${JSON.stringify({
  database: db.replace(/^.*@/, ''),
  release: execFileSync('git', ['-C', worktree, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(),
  key: keyKind, deviceTimeColumn: hasDeviceTime, arrivingDeviceTime, storedDeviceTime: ts,
  sameIdentity: resend, forwarded: answer, rowsAtThatInstant: rows, outcome: verdict,
}, null, 2)}\n`);
