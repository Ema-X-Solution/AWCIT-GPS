// Traccar's store has its own retention, separate from ours, and it is ours to run: Traccar 6.18.1 has
// no retention setting (the old database.historyDays was removed in 4.12), so tc_positions grows until
// something deletes from it.
//
// Policy: Traccar keeps seven days (TRACCAR_RETENTION_DAYS). Our history keeps twelve months, raw
// packets fourteen days, trips and alerts twelve months. The two stores are separate on purpose:
// shortening Traccar's window must never shorten the history we keep.
//
// What may be deleted, and why it is a receipt rather than a cursor:
//
//   A row is deleted only when a receipt in `traccar_receipts` proves we already hold that exact
//   Traccar position. The replay cursor in `device_replay_state` says how far a device was read; it
//   cannot prove a specific position was stored, and a duplicate write leaves no row behind, so a
//   cursor-based cutoff would delete records whose only copy is in Traccar. Receipts are written by the
//   ingest in the same call that stores (or proves a duplicate of) the position.
//
//   Two ages must both be past the window: the record's own time (fixtime) and the moment Traccar
//   stored it (servertime). A device that comes back after an outage uploads buffered history whose fix
//   times are already old; without the servertime guard that history would be deleted seconds after it
//   arrived. A receipt with no servertime is never eligible, because the guard cannot be evaluated.
//
//   A position with no receipt is left alone. That covers records our pipeline refused: they are held
//   until a policy of their own exists, and the run prints how many are waiting so the pile is visible
//   instead of silently growing.
//
//   node scripts/db/traccar-retention.mjs --traccar-db postgresql://.../traccar --awcit-db postgresql://.../awcit
//   ... [--days 7] [--apply] [--batch 5000]
//
// Without --apply it prints what it would delete and changes nothing.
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
const days = Number(arg('days', process.env.TRACCAR_RETENTION_DAYS ?? '7'));
if (!Number.isFinite(days) || days <= 0) throw new Error('--days must be a positive number');
const apply = process.argv.includes('--apply');
const batch = Number(arg('batch', '5000'));

const psql = (db, sql) => execFileSync('psql', [db, '-qtA', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
const rows = (db, sql) => psql(db, sql).split('\n').filter(Boolean).map((line) => line.split('\t'));

const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();

// Receipts whose position is past both ages: these are the only positions Traccar may drop.
const eligible = rows(awcitDb, `
  SELECT d.imei, r.traccar_position_id
    FROM traccar_receipts r
    JOIN devices d ON d.id = r.device_id
   WHERE r.fixtime < '${cutoff}'
     AND r.servertime IS NOT NULL
     AND r.servertime < '${cutoff}'
   ORDER BY r.fixtime`);

const byImei = new Map();
for (const [imei, id] of eligible) {
  const list = byImei.get(imei) ?? [];
  list.push(id);
  byImei.set(imei, list);
}

const devices = rows(traccarDb, 'SELECT id, uniqueid FROM tc_devices');
let deleted = 0;
let receiptsPruned = 0;
let heldWithoutReceipt = 0;
let oldestHeld = null;

for (const [deviceId, imei] of devices) {
  const ids = byImei.get(imei) ?? [];
  let eligibleHere = 0;
  if (ids.length > 0) {
    for (let i = 0; i < ids.length; i += batch) {
      const slice = ids.slice(i, i + batch);
      const list = slice.join(',');
      // The receipt is the authorisation; the two age guards are repeated here so a receipt written
      // with an unexpected value cannot delete a fresh row.
      const sql = `DELETE FROM tc_positions p
                    WHERE p.deviceid = ${Number(deviceId)}
                      AND p.id IN (${list})
                      AND p.fixtime < '${cutoff}'
                      AND p.servertime IS NOT NULL
                      AND p.servertime < '${cutoff}'`;
      if (apply) {
        const out = psql(traccarDb, `WITH gone AS (${sql} RETURNING 1) SELECT count(*) FROM gone`);
        deleted += Number(out || 0);
        eligibleHere += Number(out || 0);
      } else {
        const out = psql(traccarDb, `SELECT count(*) FROM tc_positions p
                    WHERE p.deviceid = ${Number(deviceId)} AND p.id IN (${list})
                      AND p.fixtime < '${cutoff}'
                      AND p.servertime IS NOT NULL AND p.servertime < '${cutoff}'`);
        deleted += Number(out || 0);
        eligibleHere += Number(out || 0);
      }
    }
  }
  // Everything this device still holds past the window that no receipt covers: refused records and
  // anything the replay has not reached yet. Counted, never touched.
  const held = rows(traccarDb, `SELECT count(*)::text || '\t' || coalesce(min(p.fixtime)::text, '') FROM tc_positions p
      WHERE p.deviceid = ${Number(deviceId)} AND p.fixtime < '${cutoff}'`);
  const pastCutoff = Number(held[0]?.[0] ?? 0);
  const coveredHere = eligibleHere;
  const n = Math.max(0, pastCutoff - coveredHere);
  if (n > 0) {
    heldWithoutReceipt += n;
    if (held[0]?.[1] && (!oldestHeld || held[0][1] < oldestHeld)) oldestHeld = held[0][1];
  }
}

// The receipts did their job once the row they point at is gone from the buffer. Pruning them keeps
// the table bounded; a receipt whose delete failed is pruned too, which costs nothing but a leftover
// row in Traccar, and never a lost position.
if (apply) {
  receiptsPruned = Number(psql(awcitDb, `
    DELETE FROM traccar_receipts
     WHERE fixtime < '${cutoff}' AND servertime IS NOT NULL AND servertime < '${cutoff}'`) || 0);
}

const summary = {
  days,
  apply,
  devices: devices.length,
  receiptsEligible: eligible.length,
  deletedFromTraccar: deleted,
  heldWithoutReceipt,
  oldestHeldWithoutReceipt: oldestHeld,
  receiptsPruned,
};
console.log(JSON.stringify(summary, null, 2));
