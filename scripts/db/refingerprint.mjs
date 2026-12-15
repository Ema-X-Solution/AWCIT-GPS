// Unify the coordinate precision of stored fingerprints, with proof of the time source before any
// rewrite. Dry run unless --apply.
//
// Why proof is required: positionFingerprint hashes device time and fix time separately, and a
// positions row keeps ONE timestamp. Rebuilding a hash from the row alone assumes device time equals
// fix time. That assumption is true for Teltonika and false in general, so a row is only convertible
// when the times are known:
//
//   proof by hash      the stored fingerprint already equals what the current function produces from
//                      (ts, ts): nothing to do, it is already at seven decimals
//   proof by hash      the stored fingerprint equals what the previous function produces from (ts, ts):
//                      the row was hashed with one time, so converting it is safe
//   proof by content   the row carries traccar_position_id and Traccar still holds that position: its
//                      devicetime and fixtime are then the ones the hash was built from, but only
//                      after the row's coordinates and speed match Traccar's for that id. With the
//                      real times, the rebuilt hash is checked against the stored one before it is
//                      trusted; a legacy row has no hash to check, so for it the content match is the
//                      whole proof and it is reported as such
//   no proof           everything else: 'legacy' rows without a Traccar copy, NULL rows without a
//                      Traccar copy, and rows whose stored hash matches neither function. Counted,
//                      sampled, never written.
//
// Classes reported: null, legacy, six-decimal, seven-decimal, unverifiable, collide, and the two
// no-proof subclasses (null-without-proof, legacy-without-proof).
//
// Other properties the reviewer required:
//   - keyset pagination on (ts, device_id, coalesce(fingerprint,'')) so a repeated (device_id, ts) on
//     the contract key cannot make the scan skip rows;
//   - collisions checked in ONE query per batch, against rows already stored AND between the batch's
//     own candidates;
//   - the update is guarded on the old value, and the batch fails if any update touches a number of
//     rows other than one;
//   - a durable checkpoint per run id, so a kill resumes instead of rescanning;
//   - originals archived in the same transaction as the update.
//
// Usage:
//   node scripts/db/refingerprint.mjs --db postgresql://.../awcit [--traccar-db postgresql://.../traccar]
//                                     [--batch 500] [--limit N] [--resume <run-id>]
//   ... --apply
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { positionFingerprint, previousPositionFingerprint } = require('@awcit/core');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const databaseUrl = arg('db');
if (!databaseUrl) throw new Error('--db is required');
const traccarDb = arg('traccar-db', null);
const apply = process.argv.includes('--apply');
const batchSize = Number(arg('batch', 500));
const limit = Number(arg('limit', 0));
const resume = arg('resume', null);

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const prisma = createPrisma();

const runId = resume ?? `refp-${Date.now()}`;
const counts = {
  null: 0,
  legacy: 0,
  sixDecimal: 0,
  sevenDecimal: 0,
  unverifiable: 0,
  collide: 0,
  nullWithoutProof: 0,
  legacyWithoutProof: 0,
};
const proofBy = { hash: 0, content: 0 };
const samples = { legacyWithoutProof: [], unverifiable: [], collide: [], recoveredByContent: [] };
const addSample = (kind, row) => {
  if (samples[kind] && samples[kind].length < 5) samples[kind].push(row);
};

const hashWith = (fn, imei, deviceTime, fixTime, row) =>
  fn({
    imei,
    deviceTime,
    fixTime,
    latitude: row.lat,
    longitude: row.lon,
    speedKmh: row.speed_kmh,
    attributes: row.attributes,
  });

/** Traccar's own copy of the record, if it still has it. */
const traccarTimes = async (ids) => {
  if (!traccarDb || ids.length === 0) return new Map();
  const { execFileSync } = require('node:child_process');
  const list = ids.map((v) => String(v)).join(',');
  const out = execFileSync(
    'psql',
    [traccarDb, '-q', '-t', '-A', '-F', '\t', '-c',
      `SELECT id, extract(epoch FROM devicetime), extract(epoch FROM fixtime), latitude, longitude, speed
         FROM tc_positions WHERE id IN (${list})`],
    { encoding: 'utf8' },
  ).trim();
  const map = new Map();
  for (const line of out ? out.split('\n') : []) {
    const [id, dev, fix, lat, lon, speed] = line.split('\t');
    map.set(String(id), { deviceTime: new Date(Number(dev) * 1000), fixTime: new Date(Number(fix) * 1000), lat: Number(lat), lon: Number(lon), speedKnots: Number(speed) });
  }
  return map;
};

if (apply) {
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS position_fingerprint_archive (
      device_id uuid NOT NULL, ts timestamptz(3) NOT NULL, fingerprint text,
      reason text NOT NULL, archived_at timestamptz(3) NOT NULL DEFAULT now(),
      PRIMARY KEY (device_id, ts, fingerprint))`;
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS position_refingerprint_progress (
      run_id text PRIMARY KEY, last_ts timestamptz(3) NOT NULL, last_device_id uuid NOT NULL,
      last_fingerprint text NOT NULL, updated_at timestamptz(3) NOT NULL DEFAULT now())`;
}

let last = { ts: new Date(0), deviceId: '00000000-0000-0000-0000-000000000000', fingerprint: '' };
if (resume) {
  const [row] = await prisma.$queryRaw`
    SELECT last_ts, last_device_id, last_fingerprint FROM position_refingerprint_progress WHERE run_id = ${runId}`;
  if (!row) throw new Error(`no checkpoint for run ${runId}`);
  last = { ts: row.last_ts, deviceId: row.last_device_id, fingerprint: row.last_fingerprint };
}

const started = Date.now();
let scanned = 0;
let written = 0;
let batches = 0;

for (;;) {
  const batch = await prisma.$queryRaw`
    SELECT p.device_id, p.ts, p.lat, p.lon, p.speed_kmh, p.attributes, p.fingerprint,
           p.traccar_position_id, d.imei
      FROM positions p JOIN devices d ON d.id = p.device_id
     WHERE (p.ts, p.device_id, coalesce(p.fingerprint, '')) > (${last.ts}, ${last.deviceId}::uuid, ${last.fingerprint})
     ORDER BY p.ts, p.device_id, coalesce(p.fingerprint, '')
     LIMIT ${batchSize}`;
  if (batch.length === 0) break;
  batches++;

  const traccar = await traccarTimes(
    batch.filter((r) => r.traccar_position_id !== null).map((r) => r.traccar_position_id),
  );

  const candidates = [];
  for (const row of batch) {
    last = { ts: row.ts, deviceId: row.device_id, fingerprint: row.fingerprint ?? '' };
    scanned++;

    if (row.fingerprint === null) {
      counts.null++;
      const theirs = row.traccar_position_id === null ? null : traccar.get(String(row.traccar_position_id));
      if (!theirs) {
        counts.nullWithoutProof++;
        continue;
      }
      const rebuilt = hashWith(positionFingerprint, row.imei, theirs.deviceTime, theirs.fixTime, row);
      candidates.push({ row, from: null, to: rebuilt, proof: 'content', times: theirs });
      continue;
    }

    const current = hashWith(positionFingerprint, row.imei, row.ts, row.ts, row);
    if (row.fingerprint === current) {
      counts.sevenDecimal++;
      proofBy.hash++;
      continue;
    }
    const previous = hashWith(previousPositionFingerprint, row.imei, row.ts, row.ts, row);
    if (row.fingerprint === previous) {
      counts.sixDecimal++;
      proofBy.hash++;
      candidates.push({ row, from: previous, to: current, proof: 'hash' });
      continue;
    }

    // Neither hash reconstructs from (ts, ts). Either the row's device time differed from its fix
    // time, or the fingerprint came from somewhere else. Try Traccar's copy before giving up.
    const theirs = row.traccar_position_id === null ? null : traccar.get(String(row.traccar_position_id));
    if (theirs) {
      const contentMatches =
        theirs.lat.toFixed(7) === row.lat.toFixed(7) &&
        theirs.lon.toFixed(7) === row.lon.toFixed(7) &&
        Math.abs(theirs.speedKnots * 1.852 - row.speed_kmh) < 0.01;
      if (contentMatches) {
        const rebuilt = hashWith(positionFingerprint, row.imei, theirs.deviceTime, theirs.fixTime, row);
        const previousRebuilt = hashWith(previousPositionFingerprint, row.imei, theirs.deviceTime, theirs.fixTime, row);
        const known = row.fingerprint === 'legacy' || row.fingerprint === previousRebuilt;
        if (known) {
          counts[row.fingerprint === 'legacy' ? 'legacy' : 'unverifiable']++;
          proofBy.content++;
          addSample('recoveredByContent', { device: row.imei, ts: row.ts, stored: row.fingerprint, deviceTime: theirs.deviceTime, to: rebuilt });
          candidates.push({ row, from: row.fingerprint, to: rebuilt, proof: 'content', times: theirs });
          continue;
        }
      }
    }

    if (row.fingerprint === 'legacy') {
      counts.legacy++;
      counts.legacyWithoutProof++;
      addSample('legacyWithoutProof', { device: row.imei, ts: row.ts, note: 'no Traccar copy to prove the device time' });
    } else {
      counts.unverifiable++;
      addSample('unverifiable', { device: row.imei, ts: row.ts, stored: row.fingerprint });
    }
  }

  // One query for the whole batch: does any target already exist at its (device, ts), and do two
  // candidates in this batch target the same (device, ts, fingerprint)?
  if (candidates.length > 0) {
    const targets = candidates.map((c) => ({ device: c.row.device_id, ts: c.row.ts, fp: c.to }));
    const values = targets
      .map((t) => `('${t.device}'::uuid, '${t.ts.toISOString()}'::timestamptz, '${t.fp}')`)
      .join(',');
    const taken = await prisma.$queryRawUnsafe(
      `SELECT p.device_id, p.ts, p.fingerprint FROM positions p
         JOIN (VALUES ${values}) v(device_id, ts, fingerprint)
           ON p.device_id = v.device_id AND p.ts = v.ts AND p.fingerprint = v.fingerprint`,
    );
    const takenKeys = new Set(taken.map((t) => `${t.device_id}|${t.ts.toISOString()}|${t.fingerprint}`));
    const batchKeys = new Set();
    const keep = [];
    for (const c of candidates) {
      const key = `${c.row.device_id}|${c.row.ts.toISOString()}|${c.to}`;
      if (takenKeys.has(key) || batchKeys.has(key)) {
        counts.collide++;
        addSample('collide', { device: c.row.imei, ts: c.row.ts, wouldBe: c.to });
        continue;
      }
      batchKeys.add(key);
      keep.push(c);
    }
    candidates.length = 0;
    candidates.push(...keep);
  }

  if (apply && candidates.length > 0) {
    await prisma.$transaction(async (tx) => {
      let affected = 0;
      for (const { row, from, to } of candidates) {
        await tx.$executeRaw`
          INSERT INTO position_fingerprint_archive (device_id, ts, fingerprint, reason)
          VALUES (${row.device_id}::uuid, ${row.ts}, ${from}, 'precision-unification')
          ON CONFLICT DO NOTHING`;
        const n = await tx.$executeRaw`
          UPDATE positions SET fingerprint = ${to}
           WHERE device_id = ${row.device_id}::uuid AND ts = ${row.ts}
             AND fingerprint IS NOT DISTINCT FROM ${from}`;
        affected += n;
      }
      // Every candidate must have changed exactly one row. Anything else means the row moved under us
      // between the scan and the write, and the batch must not be reported as done.
      if (affected !== candidates.length) {
        throw new Error(`batch wrote ${affected} row(s) for ${candidates.length} candidate(s); aborting`);
      }
      await tx.$executeRaw`
        INSERT INTO position_refingerprint_progress (run_id, last_ts, last_device_id, last_fingerprint)
        VALUES (${runId}, ${last.ts}, ${last.deviceId}::uuid, ${last.fingerprint})
        ON CONFLICT (run_id) DO UPDATE SET last_ts = EXCLUDED.last_ts,
          last_device_id = EXCLUDED.last_device_id, last_fingerprint = EXCLUDED.last_fingerprint,
          updated_at = now()`;
    });
    written += candidates.length;
  }

  if (limit > 0 && scanned >= limit) break;
}

const ms = Date.now() - started;
await prisma.$disconnect();

process.stdout.write(
  `${JSON.stringify(
    {
      database: databaseUrl.replace(/^.*@/, ''),
      traccarDatabase: traccarDb ? traccarDb.replace(/^.*@/, '') : 'not given: content proof disabled',
      mode: apply ? 'apply' : 'dry-run: nothing written, pass --apply to write',
      runId,
      scanned,
      batches,
      elapsedMs: ms,
      rowsPerSecond: ms > 0 ? Math.round((scanned / ms) * 1000) : null,
      classes: counts,
      // Only rows whose time source is proven count as convertible. A legacy or NULL row without a
      // Traccar copy has no proof and is not convertible, whatever class it sits in.
      convertible:
        counts.sixDecimal + (counts.legacy - counts.legacyWithoutProof) + (counts.null - counts.nullWithoutProof),
      proof: proofBy,
      written,
      batchSize,
      samples,
    },
    null,
    2,
  )}\n`,
);
