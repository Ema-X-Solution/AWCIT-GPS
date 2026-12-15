// Traccar's store has its own retention, separate from ours, and it is ours to run: Traccar 6.18.1 has
// no retention setting (the old database.historyDays was removed in 4.12), so tc_positions grows until
// something deletes from it.
//
// Policy: Traccar keeps seven days. Our history keeps twelve months, raw packets fourteen days, trips
// and alerts twelve months. The two stores are separate on purpose: shortening Traccar's window must
// never shorten the history we keep.
//
// The handover is the part that has to be safe. A position may only be deleted from Traccar once our
// replay has confirmed it read that device up to a later instant, because until then Traccar is the only
// copy. So the cutoff is the later of "older than the retention" and "older than the device's confirmed
// replay cursor", and a device with no cursor protects everything.
//
//   node scripts/db/traccar-retention.mjs --traccar-db postgresql://.../traccar --awcit-db postgresql://.../awcit
//   ... --days 7 [--apply]
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { execFileSync } = require('node:child_process');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const traccarDb = arg('traccar-db');
const awcitDb = arg('awcit-db');
if (!traccarDb || !awcitDb) throw new Error('--traccar-db and --awcit-db are required');
const days = Number(arg('days', '7'));
const apply = process.argv.includes('--apply');

const psql = (db, sql) => execFileSync('psql', [db, '-qtA', '-F', '\t', '-c', sql], { encoding: 'utf8' }).trim();

// How far each device has been confirmed recovered, from our own replay state.
const cursors = new Map();
for (const line of psql(awcitDb, `SELECT d.imei, coalesce(r.last_to::text, '') FROM devices d
    LEFT JOIN device_replay_state r ON r.device_id = d.id`).split('\n').filter(Boolean)) {
  const [imei, lastTo] = line.split('\t');
  cursors.set(imei, lastTo || null);
}

const devices = psql(traccarDb, 'SELECT id, uniqueid FROM tc_devices').split('\n').filter(Boolean)
  .map((line) => line.split('\t'));

const cutoff = new Date(Date.now() - days * 86_400_000);
const perDevice = [];
for (const [id, imei] of devices) {
  const cursor = cursors.get(imei) ?? null;
  // A device we have never confirmed protects everything it holds.
  const bound = cursor === null ? null : new Date(Math.min(new Date(cursor).getTime(), cutoff.getTime()));
  const where = bound === null ? 'false' : `fixtime < '${bound.toISOString()}'`;
  const [count] = psql(traccarDb, `SELECT count(*) FROM tc_positions WHERE deviceid = ${Number(id)} AND ${where}`)
    .split('\n');
  perDevice.push({ traccarDeviceId: Number(id), imei, confirmedCursor: cursor, deletable: Number(count) });
}

const deletable = perDevice.reduce((a, b) => a + b.deletable, 0);
const protectedByNoCursor = perDevice.filter((d) => d.confirmedCursor === null).length;
let deleted = 0;
if (apply && deletable > 0) {
  for (const device of perDevice) {
    if (device.deletable === 0) continue;
    const bound = new Date(Math.min(new Date(device.confirmedCursor).getTime(), cutoff.getTime()));
    deleted += Number(psql(traccarDb,
      `WITH gone AS (DELETE FROM tc_positions WHERE deviceid = ${device.traccarDeviceId} AND fixtime < '${bound.toISOString()}' RETURNING 1)
       SELECT count(*) FROM gone`));
  }
}

process.stdout.write(`${JSON.stringify({
  mode: apply ? 'apply' : 'dry-run: nothing deleted, pass --apply',
  traccarRetentionDays: days,
  cutoff: cutoff.toISOString(),
  devices: devices.length,
  devicesProtectedByNoConfirmedCursor: protectedByNoCursor,
  deletableRows: deletable,
  deletedRows: deleted,
  perDevice: perDevice.filter((d) => d.deletable > 0).slice(0, 10),
}, null, 2)}\n`);
