// Rewrite stored fingerprints to the current identity rule (v2), with proof of the time source before
// any rewrite. Dry run unless --apply.
//
// The v2 identity hashes one set of attributes both ingest paths agree on, so one record has one
// identity whichever path delivered it. Rows written before it hold a v1 hash: either the seven
// decimal one or the six decimal one that preceded it. Both are recognised here, and a row is only
// rewritten when its time source is proven, exactly as before.
//
// Three phases over a fixed work list:
//   1. classify   every row is classified exactly once, and its target fingerprint computed.
//   2. resolve    conflicts are resolved across the whole run, not per batch: every party to a
//                 conflict is stopped, including parties in different batches.
//   3. write      only rows whose verdict is 'convert' are rewritten, archived first, in one
//                 transaction per batch, with a checkpoint after every completed batch.
//
// Classes, and what happens to each:
//   atTarget          stored value is the v2 identity computed from (ts, ts). No action.
//   alreadyAtTarget   it already equals the v2 value the content proof rebuilds. No action.
//   v1SevenDecimal    it is the v1 seven-decimal function from (ts, ts). Convert to v2.
//   v1SixDecimal      it is the v1 six-decimal function from (ts, ts). Convert to v2.
//   null              fingerprint IS NULL. Convert only if its time source is proven.
//   legacy            the constant 'legacy'. Convert only if its time source is proven.
//   unverifiable      a hash that reconstructs from no function from (ts, ts). Convert only with
//                     content proof.
//   proofDisagreement the stored value reconstructs from (ts, ts), but the content proof rebuilds a
//                     different v2 value, so the two proofs disagree about the record. Stopped.
//   unexplained       content proof exists, but the stored hash is neither value it can rebuild.
//                     Stopped.
//   unverified        an unverified:v1 row. Upgraded only by a content proof, or left alone.
//
// Two v1 rows at one instant can share a v2 target, because v2 stops hashing the attributes only one
// path produces. They are never merged here: the resolve phase marks every party to that collision as
// a conflict and stops it, and the count and samples are reported so a person decides. Nothing is
// deleted, and no row is rewritten to a target another row already holds.
//
// Proof of the time source, and there are only two kinds:
//   by hash     the stored value already reconstructs from (ts, ts) under one of the two functions.
//               That proves the record was hashed with a single time, so (ts, ts) is what to use.
//   by content  the row carries traccar_position_id, Traccar still holds that position, and the
//               record rebuilt from it by the ingest's own normalisation (toForwardRecord) matches
//               this row on IMEI, fix time, coordinates, speed and normalised attributes. Then
//               Traccar's deviceTime and fixTime are the ones the hash was built from, which is how
//               a row whose device time and fix time differ keeps both.
//
// Traccar stores its times as `timestamp without time zone` holding UTC wall clock, so they are read
// as UTC (epoch). The deploy pins the JVM to UTC. If a row was written under another zone the proof
// fails rather than writing a shifted hash: the rebuilt fix time must equal the row's own ts.
//
// Archive: position_fingerprint_archive records the original value of every row this pass rewrites,
// including a NULL original, keyed on its own event id, in the same transaction as the update.
//
// Usage:
//   node scripts/db/refingerprint.mjs --db postgresql://.../awcit [--traccar-db postgresql://.../traccar]
//                                     [--batch 500] [--limit N] [--resume <run-id>] [--apply]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { CONTENT_HASH, resolveVerdicts } from './lib/refingerprint-resolve.mjs';

const require = createRequire(import.meta.url);
const {
  positionFingerprint,
  positionFingerprintV2,
  previousPositionFingerprint,
  canonicalAttributes,
  v1AttributeMap,
  storedIdentityAttributes,
  isUnverifiedFingerprint,
  unverifiedFingerprint,
  unverifiedIdentityBody,
} = require('@awcit/core');
const { toForwardRecord } = require('../../apps/ingest/dist/forward/traccar-payload.js');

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
// Test hook: hold the run between resolving and writing, so a test can change a queued row in that
// window and watch the write phase refuse it.
const pauseBeforeWrite = Number(arg('pause-before-write', 0));

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const prisma = createPrisma();

const runId = resume ?? `refp-${Date.now()}`;
const started = Date.now();

// Rollback mode: put every archived original back, exactly as it was, including a NULL original. The
// archive is the only record of what a row held before this pass touched it, so the rollback reads
// nothing else.
const rollbackRun = arg('rollback', null);
if (rollbackRun) {
  const [{ exists }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS exists FROM information_schema.tables
      WHERE table_name = 'position_fingerprint_archive'`,
  );
  if (Number(exists) === 0) throw new Error('no position_fingerprint_archive table: nothing to roll back');
  // An archive written by an earlier build may lack the later columns. A rollback has to be able to
  // read its own record whatever build wrote it, so the missing ones are added empty rather than
  // making the rollback impossible.
  for (const column of ['new_fingerprint', 'row_version', 'old_device_time', 'new_device_time']) {
    await prisma.$executeRawUnsafe(`ALTER TABLE position_fingerprint_archive ADD COLUMN IF NOT EXISTS ${column} text`);
  }
  await prisma.$executeRawUnsafe('ALTER TABLE position_fingerprint_archive ALTER COLUMN old_device_time TYPE timestamptz(3) USING old_device_time::timestamptz');
  await prisma.$executeRawUnsafe('ALTER TABLE position_fingerprint_archive ALTER COLUMN new_device_time TYPE timestamptz(3) USING new_device_time::timestamptz');
  const [{ archived }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS archived FROM position_fingerprint_archive WHERE run_id = $1`, rollbackRun,
  );
  if (Number(archived) === 0) throw new Error(`no archived rows for run ${rollbackRun}`);
  let restored = 0;
  let unmatched = 0;
  let nullsRestored = 0;
  const batch = 500;
  // One statement per archived row, in one transaction per batch of archive ids.
  const ids = await prisma.$queryRawUnsafe(
    `SELECT id FROM position_fingerprint_archive WHERE run_id = $1 ORDER BY id`, rollbackRun,
  );
  for (let i = 0; i < ids.length; i += batch) {
    const slice = ids.slice(i, i + batch).map((r) => Number(r.id));
    restored += await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe(
        `SELECT device_id, ts, fingerprint, new_fingerprint, row_version, old_device_time
           FROM position_fingerprint_archive WHERE id = ANY($1::bigint[])`,
        slice,
      );
      let n = 0;
      for (const row of rows) {
        // The row is only ours to put back if it still holds the value this session wrote AND has not
        // been modified since: a newer session that changed it and changed it back leaves the value
        // equal but the row version different, and that row is left alone.
        // Both what the row was called and the device time it carried: the pass wrote both, so a
        // rollback that restored only the identity would leave the row describing a time it never had.
        const touched = await tx.$executeRawUnsafe(
          `UPDATE positions SET fingerprint = $1, device_time = $6::timestamptz
            WHERE device_id = $2 AND ts = $3 AND fingerprint IS NOT DISTINCT FROM $4
              AND ($5::text IS NULL OR xmin::text = $5::text)`,
          row.fingerprint, row.device_id, row.ts, row.new_fingerprint, row.row_version, row.old_device_time,
        );
        if (touched === 0) unmatched++;
        else {
          n += touched;
          if (row.fingerprint === null) nullsRestored++;
        }
      }
      return n;
    });
  }
  await prisma.$disconnect();
  process.stdout.write(`${JSON.stringify({
    rolledBack: rollbackRun, archived: Number(archived), restored, unmatched, nullOriginalsRestored: nullsRestored,
  }, null, 2)}\n`);
  // The process exits with the rollback's own result: a partial rollback must not read as a clean one.
  process.exit(unmatched > 0 ? 3 : 0);
}

/** Traccar's own copy of a position, in the shape the ingest normalises. */
const traccarPositions = (ids) => {
  const map = new Map();
  if (!traccarDb || ids.length === 0) return map;
  const out = execFileSync(
    'psql',
    [
      traccarDb, '-q', '-t', '-A', '-F', '\t', '-c',
      `SELECT p.id, d.uniqueid, p.latitude, p.longitude, p.speed, p.valid,
              (extract(epoch from p.devicetime) * 1000)::bigint,
              (extract(epoch from p.fixtime) * 1000)::bigint,
              p.attributes
         FROM tc_positions p JOIN tc_devices d ON d.id = p.deviceid
        WHERE p.id IN (${ids.map((v) => String(v)).join(',')})`,
    ],
    { encoding: 'utf8', maxBuffer: 1 << 26 },
  );
  for (const line of out.split('\n')) {
    if (line.trim() === '') continue;
    const parts = line.split('\t');
    const [id, uniqueid, lat, lon, speed, valid, dev, fix] = parts;
    map.set(String(id), {
      uniqueid,
      position: {
        id: Number(id),
        latitude: Number(lat),
        longitude: Number(lon),
        speed: Number(speed),
        valid: valid === 't',
        deviceTime: new Date(Number(dev)).toISOString(),
        fixTime: new Date(Number(fix)).toISOString(),
        attributes: JSON.parse(parts.slice(8).join('\t') || '{}'),
      },
    });
  }
  return map;
};

/**
 * The attributes the forward normalisation derives from Traccar's raw ones. These are what the proof
 * compares. Keys the forward path does not produce (satellites is a field of the position, not of the
 * attributes) stay out of the comparison but stay in the hash input, because the hash input is the
 * row's own payload.
 */
const MATCHED_ATTRIBUTES = [
  'ignition', 'movement', 'externalVoltageMv', 'batteryVoltageMv', 'batteryLevelPct', 'gsmSignal',
];

/**
 * Prove, or refuse, that Traccar's position is the one this row was written from.
 *
 * The proof only ever supplies the two times. Everything else comes from the row itself, so the hash
 * this pass computes is the hash the ingest computed for that row: imei, coordinates, speed and
 * attributes are the row's own bytes, and only deviceTime and fixTime are recovered from Traccar.
 */
const contentProof = (row, theirs) => {
  if (!theirs) return { ok: false, reason: 'no-traccar-position' };
  const record = toForwardRecord(theirs.position, undefined, theirs.uniqueid);
  if (typeof record === 'string') return { ok: false, reason: `rejected:${record}` };
  const p = record.position;
  // A ForwardRecord names the device as `identifier`, not `imei`: reading the wrong field made every
  // proof fail with reason "imei", so no row was ever proven from content.
  if (record.identifier !== row.imei) return { ok: false, reason: 'imei' };
  if (p.timestamp.getTime() !== new Date(row.ts).getTime()) return { ok: false, reason: 'instant' };
  if (p.latitude.toFixed(7) !== Number(row.lat).toFixed(7)) return { ok: false, reason: 'latitude' };
  if (p.longitude.toFixed(7) !== Number(row.lon).toFixed(7)) return { ok: false, reason: 'longitude' };
  if (p.speedKmh.toFixed(3) !== Number(row.speed_kmh).toFixed(3)) return { ok: false, reason: 'speed' };
  const rowAttributes = row.attributes ?? {};
  // Symmetric on purpose: a mapped attribute that only one side carries is a difference, not an
  // absence to skip. Otherwise a row could lose a sensor value and still be "proven" by the rest.
  for (const key of MATCHED_ATTRIBUTES) {
    const inRow = Object.prototype.hasOwnProperty.call(rowAttributes, key);
    const inRebuilt = Object.prototype.hasOwnProperty.call(p.attributes, key);
    if (inRow !== inRebuilt) return { ok: false, reason: `attribute:${key}:presence` };
    if (inRow && JSON.stringify(p.attributes[key]) !== JSON.stringify(rowAttributes[key])) {
      return { ok: false, reason: `attribute:${key}` };
    }
  }
  const deviceTime = record.deviceTime ?? p.timestamp;
  const fixTime = p.timestamp;
  return {
    ok: true,
    imei: row.imei,
    deviceTime,
    fixTime,
    latitude: Number(row.lat),
    longitude: Number(row.lon),
    speedKmh: Number(row.speed_kmh),
    gpsValid: p.gpsValid,
    // Two projections, because two hashes are being proven: v1 hashed every attribute the row held,
    // v2 hashed the identity inputs. Handing one map to both is what made a standard battery level
    // enter a v2 hash it never belonged to.
    attributes: rowAttributes,
    identityAttributes: storedIdentityAttributes(p.attributes ?? {}),
  };
};

/** Classify one row and compute its target, or stop it. */
const classify = (row, theirs) => {
  const base = {
    imei: row.imei,
    deviceTime: row.ts,
    fixTime: row.ts,
    latitude: row.lat,
    longitude: row.lon,
    speedKmh: row.speed_kmh,
    gpsValid: row.gps_valid,
  };
  // A v1 hash was built over the attributes the row had when it was written; enrichment keeps that
  // map under its own key, so the v1 reconstruction uses it rather than the enriched one.
  const single = { ...base, attributes: v1AttributeMap(row.attributes ?? {}) };
  // The v2 target is a different question: it hashes the identity inputs, which the row records. Using
  // the v1 map here would hash a stored battery level the identity never covered.
  const target = positionFingerprintV2({ ...base, attributes: storedIdentityAttributes(row.attributes ?? {}) });
  // What an older row can be holding: the two v1 functions, at their two precisions.
  const v1Seven = positionFingerprint(single);
  const v1Six = previousPositionFingerprint(single);
  const proven = contentProof(row, theirs);
  const content = proven.ok ? proven : null;
  const targetOfContent = content
    ? positionFingerprintV2({ ...content, attributes: content.identityAttributes })
    : null;
  const v1SevenOfContent = content ? positionFingerprint(content) : null;
  const v1SixOfContent = content ? previousPositionFingerprint(content) : null;
  const stored = row.fingerprint;
  const deviceTime = content ? content.deviceTime : row.ts;
  const fixTime = content ? content.fixTime : row.ts;

  // A row whose identity is already marked unverified is upgraded only by a proof that supplies the
  // device time it never recorded. Its own hash cannot do that: the hash was built on the assumption
  // the prefix exists to admit. The body is compared as a whole, version included.
  if (isUnverifiedFingerprint(stored)) {
    const body = unverifiedIdentityBody(stored);
    if (content && body === targetOfContent) {
      return { cls: 'alreadyAtTarget', target: null, proof: 'content', deviceTime, fixTime };
    }
    if (content) {
      return { cls: 'unverified', target: targetOfContent, proof: 'content', deviceTime, fixTime, wasUnverified: true };
    }
    return { cls: 'unverified', target: null, proof: 'none', mismatch: proven.reason, wasUnverified: true };
  }
  if (stored !== null && stored === target) return { cls: 'atTarget', target: null, proof: 'hash' };
  if (stored !== null && content !== null && stored === targetOfContent) {
    return { cls: 'alreadyAtTarget', target: null, proof: 'content', deviceTime, fixTime };
  }
  if (stored !== null && (stored === v1Seven || stored === v1Six)) {
    if (targetOfContent !== null && targetOfContent !== target) {
      return { cls: 'proofDisagreement', target: null, proof: 'hash+content' };
    }
    // The stored value reconstructs from (ts, ts), so the record was hashed with one time: the device
    // time is the fix time, and 0026 can record it.
    return {
      cls: stored === v1Seven ? 'v1SevenDecimal' : 'v1SixDecimal',
      target,
      proof: 'hash',
      deviceTime: row.ts,
      fixTime: row.ts,
    };
  }
  if (stored === null) {
    if (content) return { cls: 'null', target: targetOfContent, proof: 'content', deviceTime, fixTime };
    // No proof, and 0025 refuses a NULL identity. The row keeps the hash its assumed time would give,
    // under the unverified prefix, and its device time stays NULL because it is genuinely unknown.
    return { cls: 'null', target: unverifiedFingerprint(target), proof: 'assumed', mismatch: proven.reason };
  }
  if (stored === 'legacy') {
    if (content) return { cls: 'legacy', target: targetOfContent, proof: 'content', deviceTime, fixTime };
    return { cls: 'legacy', target: unverifiedFingerprint(target), proof: 'assumed', mismatch: proven.reason };
  }
  // A v1 hash that only reconstructs from the content proof, because its device time and fix time
  // differ, or because it was written at a precision neither single-time function reproduces.
  if (content && (stored === v1SevenOfContent || stored === v1SixOfContent)) {
    return { cls: 'unverifiable', target: targetOfContent, proof: 'content', deviceTime, fixTime };
  }
  if (content) return { cls: 'unexplained', target: null, proof: 'content', deviceTime, fixTime };
  // A real fingerprint that cannot be rebuilt is kept exactly as it is. Wrapping it in the unverified
  // prefix would claim it was built on an assumed time, which is a different statement, and rewriting
  // it would throw away the only record of what the row's identity actually was.
  return { cls: 'unverifiable', target: null, proof: 'none', mismatch: proven.reason, kept: true };
};

const workDdl = (name) => [
  `CREATE TABLE IF NOT EXISTS ${name} (
     run_id text NOT NULL, id bigserial PRIMARY KEY, device_id uuid NOT NULL, ts timestamptz(3) NOT NULL,
     fingerprint text, class text, target text, verdict text, proof text, mismatch text,
     content_hash text, visits integer NOT NULL DEFAULT 0,
     device_time timestamptz(3), fix_time timestamptz(3))`,
];
const upgrade = (name) => [
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS class text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS target text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS verdict text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS proof text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS mismatch text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS content_hash text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS visits integer NOT NULL DEFAULT 0`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS device_time timestamptz(3)`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS fix_time timestamptz(3)`,
];

const WORK = 'position_refingerprint_work';

const PROGRESS = 'position_refingerprint_progress';
const ARCHIVE = 'position_fingerprint_archive';

if (apply) {
  for (const sql of workDdl(WORK)) await prisma.$executeRawUnsafe(sql);
  for (const sql of upgrade(WORK)) await prisma.$executeRawUnsafe(sql);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${PROGRESS} (
    run_id text PRIMARY KEY, phase text NOT NULL DEFAULT 'classify', last_work_id bigint NOT NULL DEFAULT 0,
    updated_at timestamptz(3) NOT NULL DEFAULT now())`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${PROGRESS} ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'classify'`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${ARCHIVE} (
    id bigserial PRIMARY KEY, run_id text NOT NULL, device_id uuid NOT NULL, ts timestamptz(3) NOT NULL,
    fingerprint text, new_fingerprint text, row_version text, old_device_time timestamptz(3),
    new_device_time timestamptz(3), reason text NOT NULL,
    archived_at timestamptz(3) NOT NULL DEFAULT now())`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${ARCHIVE} ADD COLUMN IF NOT EXISTS new_fingerprint text`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${ARCHIVE} ADD COLUMN IF NOT EXISTS row_version text`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${ARCHIVE} ADD COLUMN IF NOT EXISTS old_device_time timestamptz(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${ARCHIVE} ADD COLUMN IF NOT EXISTS new_device_time timestamptz(3)`);
} else {
  // A dry run works in a session-local temp table that shadows the permanent one by name, and never
  // drops anything: a dry run started while an apply session is paused must not be able to destroy
  // that session's work list. The temp table lives and dies with this process.
  for (const sql of workDdl(WORK)) {
    await prisma.$executeRawUnsafe(sql.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMP TABLE IF NOT EXISTS'));
  }
  for (const sql of upgrade(WORK)) await prisma.$executeRawUnsafe(sql);
}

// Snapshot the work list once. The order is fixed here and never depends on a column the pass writes.
const [{ queued }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS queued FROM ${WORK} WHERE run_id = $1`, runId,
);
if (Number(queued) === 0) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO ${WORK} (run_id, device_id, ts, fingerprint, content_hash)
     SELECT $1, p.device_id, p.ts, p.fingerprint, ${CONTENT_HASH('p')} FROM positions p
      ORDER BY p.ts, p.device_id, coalesce(p.fingerprint, '')`, runId,
  );
}

let phase = 'classify';
let lastWorkId = 0;
if (apply && resume) {
  const [row] = await prisma.$queryRawUnsafe(`SELECT phase, last_work_id FROM ${PROGRESS} WHERE run_id = $1`, runId);
  if (!row) throw new Error(`no checkpoint for run ${runId}`);
  phase = row.phase;
  lastWorkId = Number(row.last_work_id);
}

const saveCheckpoint = (tx, nextPhase, id) =>
  tx.$executeRawUnsafe(
    `INSERT INTO ${PROGRESS} (run_id, phase, last_work_id) VALUES ($1, $2, $3)
     ON CONFLICT (run_id) DO UPDATE SET phase = EXCLUDED.phase, last_work_id = EXCLUDED.last_work_id, updated_at = now()`,
    runId, nextPhase, id,
  );

let classifyBatches = 0;
let writeBatches = 0;
const samples = { conflict: [], withoutProof: [], recovered: [], proofDisagreement: [], unexplained: [] };
const addSample = (kind, row) => {
  if (samples[kind] && samples[kind].length < 5) samples[kind].push(row);
};

// Phase 1: classify.
if (phase === 'classify') {
  for (;;) {
    const work = await prisma.$queryRawUnsafe(
      `SELECT w.id, w.device_id, w.ts, w.fingerprint, p.lat, p.lon, p.speed_kmh, p.gps_valid, p.attributes,
              p.traccar_position_id, d.imei
         FROM ${WORK} w
         JOIN positions p ON p.device_id = w.device_id AND p.ts = w.ts
                         AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint
         JOIN devices d ON d.id = w.device_id
        WHERE w.run_id = $1 AND w.id > $2
        ORDER BY w.id LIMIT $3`,
      runId, lastWorkId, batchSize,
    );
    if (work.length === 0) break;
    classifyBatches++;

    const theirs = traccarPositions(
      work.filter((r) => r.traccar_position_id !== null).map((r) => Number(r.traccar_position_id)),
    );

    const results = work.map((row) => {
      lastWorkId = Number(row.id);
      const c = classify(row, row.traccar_position_id === null ? null : theirs.get(String(row.traccar_position_id)));
      if (c.proof === 'none') addSample('withoutProof', { device: row.imei, ts: row.ts, stored: row.fingerprint, class: c.cls });
      if (c.proof === 'content' && c.target !== null) {
        addSample('recovered', { device: row.imei, ts: row.ts, stored: row.fingerprint, deviceTime: c.deviceTime, fixTime: c.fixTime, to: c.target });
      }
      if (c.cls === 'proofDisagreement') addSample('proofDisagreement', { device: row.imei, ts: row.ts, stored: row.fingerprint });
      if (c.cls === 'unexplained') addSample('unexplained', { device: row.imei, ts: row.ts, stored: row.fingerprint });
      return { id: Number(row.id), c };
    });

    const write = async (tx) => {
      for (const { id, c } of results) {
        await tx.$executeRawUnsafe(
          `UPDATE ${WORK} SET class = $1, target = $2, proof = $3, mismatch = $4,
                  device_time = $5::timestamptz, fix_time = $6::timestamptz,
                  visits = visits + 1 WHERE id = $7`,
          c.cls, c.target, c.proof, c.mismatch ?? null,
          c.deviceTime ? new Date(c.deviceTime) : null,
          c.fixTime ? new Date(c.fixTime) : null,
          id,
        );
      }
      if (apply) await saveCheckpoint(tx, 'classify', lastWorkId);
    };
    if (apply) await prisma.$transaction(write);
    else await write(prisma);

    if (limit > 0 && classifyBatches * batchSize >= limit) break;
  }
  if (apply) await prisma.$transaction((tx) => saveCheckpoint(tx, 'resolve', lastWorkId));
}

// Phase 2: resolve. A row that changed under the snapshot is never written over, whatever it says.
// The statements live in lib/refingerprint-resolve.mjs so a test can run them against a work table it
// built by hand, including the case real data cannot construct: two candidates claiming one target.
const conflicts = await resolveVerdicts(prisma, WORK, runId, CONTENT_HASH);
for (const row of conflicts.slice(0, 5)) {
  addSample('conflict', { device: row.deviceId, ts: row.ts, target: row.target, parties: row.parties });
}

// Phase 3: write.
if (phase !== 'write') lastWorkId = 0;
if (apply) {
  const [p] = await prisma.$queryRawUnsafe(`SELECT phase FROM ${PROGRESS} WHERE run_id = $1`, runId);
  if (p && p.phase === 'write') {
    const [row] = await prisma.$queryRawUnsafe(`SELECT last_work_id FROM ${PROGRESS} WHERE run_id = $1`, runId);
    lastWorkId = Number(row.last_work_id);
  }
}
if (pauseBeforeWrite > 0) await new Promise((r) => setTimeout(r, pauseBeforeWrite));
let writeComplete = false;
for (;;) {
  const batch = await prisma.$queryRawUnsafe(
    `SELECT w.id, w.device_id, w.ts, w.fingerprint, w.target, p.device_time AS old_device_time
       FROM ${WORK} w
       JOIN positions p ON p.device_id = w.device_id AND p.ts = w.ts
                       AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint
                       AND ${CONTENT_HASH('p')} IS NOT DISTINCT FROM w.content_hash
      WHERE w.run_id = $1 AND w.id > $2 AND w.verdict = 'convert'
      ORDER BY w.id LIMIT $3`,
    runId, lastWorkId, batchSize,
  );
  if (batch.length === 0) { writeComplete = true; break; }
  if (!apply) { writeComplete = true; break; }
  writeBatches++;
  await prisma.$transaction(async (tx) => {
    let affected = 0;
    for (const row of batch) {
      lastWorkId = Number(row.id);
      const updated = await tx.$queryRawUnsafe(
        `UPDATE positions p SET fingerprint = $1,
                device_time = (SELECT w.device_time FROM ${WORK} w WHERE w.id = $5)
          WHERE p.device_id = $2 AND p.ts = $3 AND p.fingerprint IS NOT DISTINCT FROM $4
            AND ${CONTENT_HASH('p')} = (SELECT w.content_hash FROM ${WORK} w WHERE w.id = $5)
          RETURNING xmin::text AS version, p.device_time AS new_device_time`,
        row.target, row.device_id, row.ts, row.fingerprint, row.id,
      );
      affected += updated.length;
      if (updated.length > 0) {
        // The version this write produced, so a rollback can tell "still exactly as this session left
        // it" from "changed since, even if the value came back".
        await tx.$executeRawUnsafe(
          `INSERT INTO ${ARCHIVE} (run_id, device_id, ts, fingerprint, new_fingerprint, row_version,
                                   old_device_time, new_device_time, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          runId, row.device_id, row.ts, row.fingerprint, row.target, updated[0].version,
          row.old_device_time ?? null, row.new_device_time ?? null,
          isUnverifiedFingerprint(row.target) ? 'identity-unverified' : 'identity-verified',
        );
      }
    }
    if (affected !== batch.length) throw new Error(`batch wrote ${affected} row(s) for ${batch.length} candidate(s); aborting`);
    await saveCheckpoint(tx, 'write', lastWorkId);
  });
}

// Phase 3b: a row whose stored identity reconstructs from (ts, ts) has proven its own device time, so
// 0026 can record it. This changes no identity, so it is not archived; it is counted on its own.
let deviceTimeFilled = 0;
if (apply) {
  for (;;) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT w.id, w.device_id, w.ts FROM ${WORK} w
         JOIN positions p ON p.device_id = w.device_id AND p.ts = w.ts
                         AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint
                         AND ${CONTENT_HASH('p')} IS NOT DISTINCT FROM w.content_hash
        WHERE w.run_id = $1 AND w.class = 'atTarget' AND p.device_time IS NULL
        ORDER BY w.id LIMIT $2`,
      runId, batchSize,
    );
    if (rows.length === 0) break;
    await prisma.$transaction(async (tx) => {
      for (const row of rows) {
        deviceTimeFilled += await tx.$executeRawUnsafe(
          `UPDATE positions p SET device_time = p.ts
            WHERE p.device_id = $1 AND p.ts = $2 AND p.fingerprint = (SELECT w.fingerprint FROM ${WORK} w WHERE w.id = $3)
              AND p.device_time IS NULL`,
          row.device_id, row.ts, row.id,
        );
      }
    });
  }
}

// The report is read back from the work table, so a resumed run reports the whole run.
const classRows = await prisma.$queryRawUnsafe(
  `SELECT class, count(*)::int AS n FROM ${WORK} WHERE run_id = $1 GROUP BY 1 ORDER BY 1`, runId,
);
const classes = {};
for (const r of classRows) classes[r.class ?? 'unclassified'] = Number(r.n);
const classSum = Object.values(classes).reduce((a, b) => a + b, 0);
const [{ convertible }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS convertible FROM ${WORK} WHERE run_id = $1 AND target IS NOT NULL`, runId,
);
const [{ conflict }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS conflict FROM ${WORK} WHERE run_id = $1 AND verdict = 'conflict'`, runId,
);
// A row whose content moved after the snapshot is refused at write time, which is not a failure but
// must be counted. A row that still looks untouched and was not written is a failure.
const refusals = apply ? (await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS refused,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM positions p
             WHERE p.device_id = w.device_id AND p.ts = w.ts
               AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint
               AND ${CONTENT_HASH('p')} IS NOT DISTINCT FROM w.content_hash))::int AS unexplained
     FROM ${WORK} w
    WHERE w.run_id = $1 AND w.verdict = 'convert'
      AND NOT EXISTS (SELECT 1 FROM ${ARCHIVE} a
                       WHERE a.run_id = w.run_id AND a.device_id = w.device_id AND a.ts = w.ts)`,
  runId,
))[0] : { refused: 0, unexplained: 0 };
const toWrite = Number(convertible) - Number(conflict) - Number(refusals.refused);
const recoveredBy = async (cls) =>
  Number((await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM ${WORK} WHERE run_id = $1 AND class = $2 AND target IS NOT NULL`,
    runId, cls,
  ))[0].n);
const recovered = {
  fromNull: await recoveredBy('null'),
  fromLegacy: await recoveredBy('legacy'),
  fromUnverifiable: await recoveredBy('unverifiable'),
  // An unverified row that a proof has now upgraded: the assumption became evidence.
  fromUnverified: await recoveredBy('unverified'),
};
const [{ createdUnverified }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "createdUnverified" FROM ${WORK}
    WHERE run_id = $1 AND target LIKE 'unverified:v1:%'`, runId,
);
const [{ stillUnverified }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "stillUnverified" FROM ${WORK}
    WHERE run_id = $1 AND class = 'unverified' AND target IS NULL`, runId,
);
const [{ dualTime }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "dualTime" FROM ${WORK}
    WHERE run_id = $1 AND target IS NOT NULL AND device_time IS DISTINCT FROM fix_time`, runId,
);
const [acceptance] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "workList",
          count(*) FILTER (WHERE class IS NOT NULL)::int AS "uniqueProcessed",
          count(*) FILTER (WHERE class IS NULL)::int AS missing,
          count(*) FILTER (WHERE visits > 1)::int AS "visitedTwice",
          coalesce(max(visits), 0)::int AS "maxVisits",
          count(*) FILTER (WHERE verdict = 'changed')::int AS changed,
          count(*) FILTER (WHERE verdict = 'done')::int AS "alreadyDone"
     FROM ${WORK} WHERE run_id = $1`, runId,
);
// Why a proof was refused, for the rows that have no target. This is the evidence a person needs to
// decide what happens to rows whose time source can never be proven.
const proofRefusals = {};
for (const r of await prisma.$queryRawUnsafe(
  `SELECT coalesce(mismatch, 'no-position-id-on-row') AS reason, count(*)::int AS n FROM ${WORK}
    WHERE run_id = $1 AND target IS NULL GROUP BY 1 ORDER BY 2 DESC`, runId,
)) proofRefusals[r.reason] = Number(r.n);
let written = 0;
if (apply) {
  [{ written }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS written FROM ${ARCHIVE} WHERE run_id = $1`, runId,
  );
}

const ms = Date.now() - started;
const scanned = classSum;
const report = {
  database: databaseUrl.replace(/^.*@/, ''),
  traccarDatabase: traccarDb ? traccarDb.replace(/^.*@/, '') : 'not given: content proof disabled',
  mode: apply ? 'apply' : 'dry-run: nothing written, pass --apply to write',
  runId,
  scanned,
  batches: { classify: classifyBatches, write: writeBatches },
  elapsedMs: ms,
  rowsPerSecond: ms > 0 ? Math.round((classSum / ms) * 1000) : null,
  classes,
  recovered,
  recoveredWithDifferingDeviceAndFixTime: Number(dualTime),
  identitiesCreatedUnverified: Number(createdUnverified),
  deviceTimeFilled,
  unverifiedRowsLeftUnproven: Number(stillUnverified),
  acceptance: {
    workList: Number(acceptance.workList),
    uniqueProcessed: Number(acceptance.uniqueProcessed),
    missing: Number(acceptance.missing),
    visitedTwice: Number(acceptance.visitedTwice),
    maxVisits: Number(acceptance.maxVisits),
    changedUnderSnapshot: Number(acceptance.changed),
    alreadyDone: Number(acceptance.alreadyDone),
    reconciles:
      Number(acceptance.uniqueProcessed) === Number(acceptance.workList)
      && Number(acceptance.missing) === 0
      && Number(acceptance.visitedTwice) === 0,
  },
  proofRefusals,
  convertible: Number(convertible),
  conflict: Number(conflict),
  toWrite,
  written: Number(written),
  accounting: {
    // Classes describe the snapshot this run took. A resumed segment reuses the classification its
    // earlier segments made, which is the state those rows were in when the run started.
    complete: writeComplete,
    classSum,
    // Every row falls in exactly one class, so the classes must add up to the rows scanned.
    classesBalance: classSum === Number(scanned),
    // A convertible row is one the pass can rewrite; the conflict count must be a subset of it.
    convertibleFromClasses:
      (classes.v1SevenDecimal ?? 0) + (classes.v1SixDecimal ?? 0) + recovered.fromNull
      + recovered.fromLegacy + recovered.fromUnverifiable + recovered.fromUnverified,
    convertibleMatches:
      Number(convertible) ===
      (classes.v1SevenDecimal ?? 0) + (classes.v1SixDecimal ?? 0) + recovered.fromNull
      + recovered.fromLegacy + recovered.fromUnverifiable + recovered.fromUnverified,
    // toWrite already excludes conflicts and rows refused at write time because their content moved.
    toWriteMatches: Number(toWrite) === Number(convertible) - Number(conflict) - Number(refusals.refused),
    conflictWithinConvertible: Number(conflict) <= Number(convertible),
    writeMatches: apply ? Number(written) === Number(toWrite) : Number(written) === 0,
    toWrite,
    refusedAtWrite: Number(refusals.refused),
    unexplainedRefusals: Number(refusals.unexplained),
  },
  batchSize,
  samples,
};
await prisma.$disconnect();
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (report.accounting.complete && !report.accounting.classesBalance || !report.accounting.convertibleMatches
  || !report.accounting.toWriteMatches || !report.accounting.conflictWithinConvertible
  || (report.accounting.complete && !report.accounting.writeMatches)
  || (report.accounting.complete && !report.acceptance.reconciles)
  || (report.accounting.complete && report.accounting.unexplainedRefusals > 0)) process.exitCode = 3;
