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
//   ingest in the same transaction that stores (or proves a duplicate of) the position.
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
//   The run is bounded in memory: receipts are read a page at a time and never all at once, so a fleet
//   of two hundred devices costs the same memory as one.
//
//   node scripts/db/traccar-retention.mjs --traccar-db postgresql://.../traccar --awcit-db postgresql://.../awcit
//   ... [--days 7] [--apply] [--batch 2000]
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
const batch = Math.max(1, Number(arg('batch', '2000')));

const psql = (db, sql) => execFileSync('psql', [db, '-qtA', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
const rows = (db, sql) => psql(db, sql).split('\n').filter(Boolean).map((line) => line.split('\t'));

const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
const eligibleWhere = `r.fixtime < '${cutoff}' AND r.servertime IS NOT NULL AND r.servertime < '${cutoff}'`;

// imei -> Traccar device id, so a page of receipts can be turned into deletes without a join across
// two databases (they are separate servers; nothing here assumes otherwise).
const traccarId = new Map();
for (const [id, imei] of rows(traccarDb, 'SELECT id, uniqueid FROM tc_devices')) traccarId.set(imei, id);

let deleted = 0;
let prunable = 0;
let receiptsSeen = 0;
// One aggregate before anything is deleted. What is still past the cutoff at the end is exactly what no
// eligible receipt covered, so the held count needs no per-device bookkeeping and cannot subtract a row
// twice.
const [beforeRow] = rows(traccarDb, `SELECT count(*), coalesce(min(fixtime)::text, '')
    FROM tc_positions WHERE fixtime < '${cutoff}'`);
const pastCutoffBefore = Number(beforeRow?.[0] ?? 0);
const oldestPastCutoff = beforeRow?.[1] || null;

// Keyset pagination over (device_id, traccar_position_id). The order makes a device's receipts
// contiguous, so each device's "before" count is taken once, before any of its rows are deleted.
let cursor = null;
for (;;) {
  const after = cursor === null ? '' : `AND (r.device_id, r.traccar_position_id) > ('${cursor.device}'::uuid, ${cursor.id})`;
  const page = rows(awcitDb, `
    SELECT d.imei, r.device_id, r.traccar_position_id
      FROM traccar_receipts r
      JOIN devices d ON d.id = r.device_id
     WHERE ${eligibleWhere} ${after}
     ORDER BY r.device_id, r.traccar_position_id
     LIMIT ${batch}`);
  if (page.length === 0) break;
  receiptsSeen += page.length;
  cursor = { device: page[page.length - 1][1], id: page[page.length - 1][2] };

  // Group the page by device: one DELETE per device per page, and one existence check for the rest.
  const byDevice = new Map();
  for (const [imei, deviceId, positionId] of page) {
    const key = `${deviceId}\t${imei}`;
    const entry = byDevice.get(key) ?? { ids: [] };
    entry.ids.push(positionId);
    byDevice.set(key, entry);
  }

  for (const [key, entry] of byDevice) {
    const [deviceId, imei] = key.split('\t');
    const tid = traccarId.get(imei);
    if (tid === undefined) {
      // Traccar has no device with this IMEI: there is no position to delete, and no receipt to prune
      // on the strength of an assumption.
      continue;
    }
    const list = entry.ids.join(',');
    const guards = `AND p.fixtime < '${cutoff}' AND p.servertime IS NOT NULL AND p.servertime < '${cutoff}'`;
    if (apply) {
      // RETURNING gives the rows that were really removed, which is the only number worth reporting.
      const gone = rows(traccarDb, `WITH gone AS (
            DELETE FROM tc_positions p
             WHERE p.deviceid = ${Number(tid)} AND p.id IN (${list}) ${guards}
            RETURNING p.id)
          SELECT id FROM gone`);
      deleted += gone.length;
      // A receipt is pruned only for a position that is now proven absent: either this run deleted it,
      // or it was already gone. A row that is still there keeps its receipt.
      const goneIds = new Set(gone.map((g) => g[0]));
      const still = new Set(rows(traccarDb, `SELECT id FROM tc_positions
          WHERE deviceid = ${Number(tid)} AND id IN (${list})`).map((r) => r[0]));
      const prune = entry.ids.filter((id) => goneIds.has(id) || !still.has(id));
      if (prune.length > 0) {
        const removed = rows(awcitDb, `WITH gone AS (
              DELETE FROM traccar_receipts
               WHERE device_id = '${deviceId}'::uuid AND traccar_position_id IN (${prune.join(',')})
              RETURNING 1)
            SELECT count(*) FROM gone`);
        prunable += Number(removed[0]?.[0] ?? 0);
      }
    } else {
      const present = rows(traccarDb, `SELECT id FROM tc_positions p
          WHERE p.deviceid = ${Number(tid)} AND p.id IN (${list}) ${guards}`);
      deleted += present.length;
      prunable += present.length;
    }
  }
}

// Everything still past the window that no eligible receipt covered: refused records, and anything the
// replay has not reached yet. Counted once, never touched.
const heldWithoutReceipt = Math.max(0, pastCutoffBefore - deleted);
const oldestHeld = heldWithoutReceipt > 0 ? oldestPastCutoff : null;

console.log(JSON.stringify({
  days,
  apply,
  batch,
  devices: traccarId.size,
  receiptsScanned: receiptsSeen,
  deletedFromTraccar: deleted,
  heldWithoutReceipt,
  oldestHeldWithoutReceipt: oldestHeld,
  receiptsPruned: apply ? prunable : 0,
  receiptsPrunable: apply ? undefined : prunable,
}, null, 2));
