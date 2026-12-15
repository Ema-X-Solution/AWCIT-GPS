// Unify the coordinate precision of stored fingerprints before the contract migration.
//
// The fingerprint is a record's identity, so this rewrites identity on rows that already exist. It is
// a production data script: it does nothing unless --apply is passed, and even then it writes only
// after archiving what it overwrites.
//
// What it classifies, recomputing both hashes from the row's own stored content:
//   null           fingerprint IS NULL: nothing to reconstruct from, and nothing to compare. Counted,
//                  never touched. These are the rows the backfill fills.
//   legacy         fingerprint = 'legacy': the constant the migration left behind. Reconstructible.
//   six-decimal    the stored hash is what the six-decimal function produces for this content.
//                  Convertible to the seven-decimal one.
//   seven-decimal  the stored hash is already the current function's. Nothing to do.
//   unverifiable   the stored hash is neither. Never touched, always reported.
//
// The reconstruction limit, and it is the important one: the table keeps ONE timestamp per row (ts).
// positionFingerprint hashes deviceTime AND fixTime separately. Every record whose device time equals
// its fix time - every Teltonika record, and every protocol that reports a single time - reconstructs
// exactly from the row. A record whose device time differed from its fix time was hashed with a value
// the row no longer holds, so its original fingerprint cannot be rebuilt. Those rows land in
// unverifiable and are left alone. They cannot be unified without the device time, and guessing
// deviceTime = fixTime for them would rewrite identity from a value nobody stored.
//
// Before any update, the original fingerprint is written to position_fingerprint_archive with the
// reason and a timestamp, in the same transaction as the update, so a rollback has the exact prior
// value per row. The archive is dropped after the rollback window (see docs/FINGERPRINT-BACKFILL.md).
//
// Each batch is one transaction and the scan is keyset-ordered on (ts, device_id), neither of which it
// changes, so an interruption costs at most the batch in flight and a re-run continues. A second run
// after a completed one finds nothing to convert: the converted rows classify as seven-decimal.
//
// Usage:
//   node scripts/db/refingerprint.mjs --db postgresql://.../awcit [--batch 500] [--limit N]
//   node scripts/db/refingerprint.mjs --db postgresql://.../awcit --apply
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { positionFingerprint, previousPositionFingerprint } = require('@awcit/core');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const databaseUrl = arg('db');
if (!databaseUrl) throw new Error('--db is required');
const apply = process.argv.includes('--apply');
const batchSize = Number(arg('batch', 500));
const limit = Number(arg('limit', 0)); // 0 = no limit

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const prisma = createPrisma();

const counts = { null: 0, legacy: 0, sixDecimal: 0, sevenDecimal: 0, unverifiable: 0, collide: 0 };
const samples = { legacy: [], sixDecimal: [], unverifiable: [], collide: [] };
const addSample = (kind, row) => {
  if (samples[kind] && samples[kind].length < 5) samples[kind].push(row);
};

const identity = (row) => ({
  imei: row.imei,
  // The only time the row still holds. Where the device reported a different device time, this is a
  // reconstruction that will not match the stored hash, which is exactly how such a row is detected.
  deviceTime: row.ts,
  fixTime: row.ts,
  latitude: row.lat,
  longitude: row.lon,
  speedKmh: row.speed_kmh,
  attributes: row.attributes,
});

const started = Date.now();
let last = { ts: new Date(0), deviceId: '00000000-0000-0000-0000-000000000000' };
let scanned = 0;
let written = 0;

if (apply) {
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS position_fingerprint_archive (
      device_id uuid NOT NULL,
      ts timestamptz(3) NOT NULL,
      fingerprint text,
      reason text NOT NULL,
      archived_at timestamptz(3) NOT NULL DEFAULT now(),
      PRIMARY KEY (device_id, ts, fingerprint)
    )`;
}

for (;;) {
  const batch = await prisma.$queryRaw`
    SELECT p.device_id, p.ts, p.lat, p.lon, p.speed_kmh, p.attributes, p.fingerprint, d.imei
      FROM positions p JOIN devices d ON d.id = p.device_id
     WHERE (p.ts, p.device_id) > (${last.ts}, ${last.deviceId}::uuid)
     ORDER BY p.ts, p.device_id
     LIMIT ${batchSize}`;
  if (batch.length === 0) break;

  const updates = [];
  for (const row of batch) {
    last = { ts: row.ts, deviceId: row.device_id };
    scanned++;

    if (row.fingerprint === null) {
      counts.null++;
      continue;
    }

    const current = positionFingerprint(identity(row));
    const previous = previousPositionFingerprint(identity(row));

    if (row.fingerprint === current) {
      counts.sevenDecimal++;
      continue;
    }
    if (row.fingerprint !== 'legacy' && row.fingerprint !== previous) {
      counts.unverifiable++;
      addSample('unverifiable', { device: row.imei, ts: row.ts, stored: row.fingerprint, reconstructed: previous });
      continue;
    }

    // A row is convertible. Before writing, check the new key: another row at the same device and
    // instant may already hold the seven-decimal value. If it does, this row is reported and left
    // alone - never deleted, never merged.
    const twin = await prisma.$queryRaw`
      SELECT 1 FROM positions
       WHERE device_id = ${row.device_id}::uuid AND ts = ${row.ts} AND fingerprint = ${current} LIMIT 1`;
    if (twin.length > 0) {
      counts.collide++;
      addSample('collide', { device: row.imei, ts: row.ts, stored: row.fingerprint, wouldBe: current });
      continue;
    }

    if (row.fingerprint === 'legacy') {
      counts.legacy++;
      addSample('legacy', { device: row.imei, ts: row.ts, from: 'legacy', to: current });
    } else {
      counts.sixDecimal++;
      addSample('sixDecimal', { device: row.imei, ts: row.ts, from: previous, to: current });
    }
    updates.push({ row, from: row.fingerprint, to: current });
  }

  if (apply && updates.length > 0) {
    // Archive and rewrite in one transaction, and guard the update on the value we classified: if the
    // row changed underneath us, the update matches nothing rather than overwriting what it did not read.
    await prisma.$transaction([
      ...updates.map(
        ({ row, from }) => prisma.$executeRaw`
          INSERT INTO position_fingerprint_archive (device_id, ts, fingerprint, reason)
          VALUES (${row.device_id}::uuid, ${row.ts}, ${from}, 'precision-unification')
          ON CONFLICT DO NOTHING`,
      ),
      ...updates.map(
        ({ row, from, to }) => prisma.$executeRaw`
          UPDATE positions SET fingerprint = ${to}
           WHERE device_id = ${row.device_id}::uuid AND ts = ${row.ts} AND fingerprint = ${from}`,
      ),
    ]);
    written += updates.length;
  }

  if (limit > 0 && scanned >= limit) break;
}

const ms = Date.now() - started;
await prisma.$disconnect();

process.stdout.write(
  `${JSON.stringify(
    {
      database: databaseUrl.replace(/^.*@/, ''),
      mode: apply ? 'apply' : 'dry-run: nothing written, pass --apply to write',
      scanned,
      elapsedMs: ms,
      rowsPerSecond: ms > 0 ? Math.round((scanned / ms) * 1000) : null,
      classes: counts,
      convertible: counts.sixDecimal + counts.legacy,
      written,
      batchSize,
      samples,
    },
    null,
    2,
  )}\n`,
);
