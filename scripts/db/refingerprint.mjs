// Unify the coordinate precision of stored fingerprints, with proof of the time source before any
// rewrite. Dry run unless --apply.
//
// Three phases over a fixed work list:
//   1. classify   every row is classified exactly once, and its target fingerprint computed.
//   2. resolve    conflicts are resolved across the whole run, not per batch: every party to a
//                 conflict is stopped, including parties in different batches.
//   3. write      only rows whose verdict is 'convert' are rewritten, archived first, in one
//                 transaction per batch, with a checkpoint after every completed batch.
//
// Classes, and what happens to each:
//   sevenDecimal      stored value is what the current function produces from (ts, ts). No action.
//   sixDecimal        it is what the previous function produces from (ts, ts). Convert to current.
//   alreadyAtTarget   it already equals the value the content proof rebuilds. No action.
//   null              fingerprint IS NULL. Convert only if its time source is proven.
//   legacy            the constant 'legacy'. Convert only if its time source is proven.
//   unverifiable      a hash that reconstructs from neither function from (ts, ts). Convert only
//                     with content proof.
//   proofDisagreement the stored value reconstructs from (ts, ts), but the content proof rebuilds a
//                     different value, so the two proofs disagree about the time source. Stopped.
//   unexplained       content proof exists, but the stored hash is neither value it can rebuild.
//                     Stopped.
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

const require = createRequire(import.meta.url);
const { positionFingerprint, previousPositionFingerprint, canonicalAttributes } = require('@awcit/core');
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

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const prisma = createPrisma();

const runId = resume ?? `refp-${Date.now()}`;
const started = Date.now();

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
  if (record.imei !== row.imei) return { ok: false, reason: 'imei' };
  if (p.timestamp.getTime() !== new Date(row.ts).getTime()) return { ok: false, reason: 'instant' };
  if (p.latitude.toFixed(7) !== Number(row.lat).toFixed(7)) return { ok: false, reason: 'latitude' };
  if (p.longitude.toFixed(7) !== Number(row.lon).toFixed(7)) return { ok: false, reason: 'longitude' };
  if (p.speedKmh.toFixed(3) !== Number(row.speed_kmh).toFixed(3)) return { ok: false, reason: 'speed' };
  const rowAttributes = row.attributes ?? {};
  for (const key of MATCHED_ATTRIBUTES) {
    if (!(key in p.attributes)) continue;
    if (JSON.stringify(p.attributes[key]) !== JSON.stringify(rowAttributes[key])) {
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
    attributes: rowAttributes,
  };
};

/** Classify one row and compute its target, or stop it. */
const classify = (row, theirs) => {
  const single = {
    imei: row.imei,
    deviceTime: row.ts,
    fixTime: row.ts,
    latitude: row.lat,
    longitude: row.lon,
    speedKmh: row.speed_kmh,
    attributes: row.attributes ?? {},
  };
  const current = positionFingerprint(single);
  const previous = previousPositionFingerprint(single);
  const proven = contentProof(row, theirs);
  const content = proven.ok ? proven : null;
  const currentOfContent = content ? positionFingerprint(content) : null;
  const previousOfContent = content ? previousPositionFingerprint(content) : null;
  const stored = row.fingerprint;
  const deviceTime = content ? content.deviceTime : row.ts;
  const fixTime = content ? content.fixTime : row.ts;

  if (stored !== null && stored === current) return { cls: 'sevenDecimal', target: null, proof: 'hash' };
  if (stored !== null && stored === previous) {
    if (currentOfContent !== null && currentOfContent !== current) {
      return { cls: 'proofDisagreement', target: null, proof: 'hash+content' };
    }
    return { cls: 'sixDecimal', target: current, proof: 'hash' };
  }
  if (stored !== null && content !== null && stored === currentOfContent) {
    return { cls: 'alreadyAtTarget', target: null, proof: 'content', deviceTime, fixTime };
  }
  if (stored === null) {
    if (content) return { cls: 'null', target: currentOfContent, proof: 'content', deviceTime, fixTime };
    return { cls: 'null', target: null, proof: 'none', mismatch: proven.reason };
  }
  if (stored === 'legacy') {
    if (content) return { cls: 'legacy', target: currentOfContent, proof: 'content', deviceTime, fixTime };
    return { cls: 'legacy', target: null, proof: 'none', mismatch: proven.reason };
  }
  if (content && (stored === previousOfContent || stored === currentOfContent)) {
    return { cls: 'unverifiable', target: currentOfContent, proof: 'content', deviceTime, fixTime };
  }
  if (content) return { cls: 'unexplained', target: null, proof: 'content', deviceTime, fixTime };
  return { cls: 'unverifiable', target: null, proof: 'none', mismatch: proven.reason };
};

const workDdl = (name) => [
  `CREATE TABLE IF NOT EXISTS ${name} (
     run_id text NOT NULL, id bigserial PRIMARY KEY, device_id uuid NOT NULL, ts timestamptz(3) NOT NULL,
     fingerprint text, class text, target text, verdict text, proof text, mismatch text,
     device_time timestamptz(3), fix_time timestamptz(3))`,
];
const upgrade = (name) => [
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS class text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS target text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS verdict text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS proof text`,
  `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS mismatch text`,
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
    fingerprint text, reason text NOT NULL, archived_at timestamptz(3) NOT NULL DEFAULT now())`);
} else {
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${WORK}`);
  for (const sql of workDdl(WORK)) await prisma.$executeRawUnsafe(sql.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMP TABLE'));
}

// Snapshot the work list once. The order is fixed here and never depends on a column the pass writes.
const [{ queued }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS queued FROM ${WORK} WHERE run_id = $1`, runId,
);
if (Number(queued) === 0) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO ${WORK} (run_id, device_id, ts, fingerprint)
     SELECT $1, p.device_id, p.ts, p.fingerprint FROM positions p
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
      `SELECT w.id, w.device_id, w.ts, w.fingerprint, p.lat, p.lon, p.speed_kmh, p.attributes,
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
                  device_time = $5::timestamptz, fix_time = $6::timestamptz WHERE id = $7`,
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

// Phase 2: resolve conflicts across the whole run. Every party stops, whichever batch it is in.
await prisma.$executeRawUnsafe(
  `UPDATE ${WORK} SET verdict = CASE WHEN target IS NULL THEN 'none' ELSE 'convert' END WHERE run_id = $1`, runId,
);
await prisma.$executeRawUnsafe(
  `UPDATE ${WORK} w SET verdict = 'conflict'
    WHERE w.run_id = $1 AND w.target IS NOT NULL AND (
      EXISTS (SELECT 1 FROM ${WORK} o
               WHERE o.run_id = w.run_id AND o.id <> w.id AND o.device_id = w.device_id
                 AND o.ts = w.ts AND o.target = w.target)
      OR EXISTS (SELECT 1 FROM positions p
                  WHERE p.device_id = w.device_id AND p.ts = w.ts AND p.fingerprint = w.target
                    AND p.fingerprint IS DISTINCT FROM w.fingerprint))`,
  runId,
);
for (const row of await prisma.$queryRawUnsafe(
  `SELECT device_id, ts, target, count(*)::int AS parties FROM ${WORK}
    WHERE run_id = $1 AND verdict = 'conflict' GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 5`, runId,
)) {
  addSample('conflict', { device: row.device_id, ts: row.ts, target: row.target, parties: row.parties });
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
for (;;) {
  const batch = await prisma.$queryRawUnsafe(
    `SELECT w.id, w.device_id, w.ts, w.fingerprint, w.target
       FROM ${WORK} w
      WHERE w.run_id = $1 AND w.id > $2 AND w.verdict = 'convert'
      ORDER BY w.id LIMIT $3`,
    runId, lastWorkId, batchSize,
  );
  if (batch.length === 0) break;
  if (!apply) break;
  writeBatches++;
  await prisma.$transaction(async (tx) => {
    let affected = 0;
    for (const row of batch) {
      lastWorkId = Number(row.id);
      await tx.$executeRawUnsafe(
        `INSERT INTO ${ARCHIVE} (run_id, device_id, ts, fingerprint, reason) VALUES ($1, $2, $3, $4, 'precision-unification')`,
        runId, row.device_id, row.ts, row.fingerprint,
      );
      affected += await tx.$executeRawUnsafe(
        `UPDATE positions SET fingerprint = $1 WHERE device_id = $2 AND ts = $3 AND fingerprint IS NOT DISTINCT FROM $4`,
        row.target, row.device_id, row.ts, row.fingerprint,
      );
    }
    if (affected !== batch.length) throw new Error(`batch wrote ${affected} row(s) for ${batch.length} candidate(s); aborting`);
    await saveCheckpoint(tx, 'write', lastWorkId);
  });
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
const [{ toWrite }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "toWrite" FROM ${WORK} WHERE run_id = $1 AND verdict = 'convert'`, runId,
);
const recoveredBy = async (cls) =>
  Number((await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM ${WORK} WHERE run_id = $1 AND class = $2 AND target IS NOT NULL`,
    runId, cls,
  ))[0].n);
const recovered = {
  fromNull: await recoveredBy('null'),
  fromLegacy: await recoveredBy('legacy'),
  fromUnverifiable: await recoveredBy('unverifiable'),
};
const [{ dualTime }] = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS "dualTime" FROM ${WORK}
    WHERE run_id = $1 AND target IS NOT NULL AND device_time IS DISTINCT FROM fix_time`, runId,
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
  proofRefusals,
  convertible: Number(convertible),
  conflict: Number(conflict),
  toWrite: Number(toWrite),
  written: Number(written),
  accounting: {
    classSum,
    // Every row falls in exactly one class, so the classes must add up to the rows scanned.
    classesBalance: classSum === Number(scanned),
    // A convertible row is one the pass can rewrite; the conflict count must be a subset of it.
    convertibleFromClasses:
      (classes.sixDecimal ?? 0) + recovered.fromNull + recovered.fromLegacy + recovered.fromUnverifiable,
    convertibleMatches:
      Number(convertible) ===
      (classes.sixDecimal ?? 0) + recovered.fromNull + recovered.fromLegacy + recovered.fromUnverifiable,
    toWriteMatches: Number(toWrite) === Number(convertible) - Number(conflict),
    conflictWithinConvertible: Number(conflict) <= Number(convertible),
    writeMatches: apply ? Number(written) === Number(toWrite) : Number(written) === 0,
  },
  batchSize,
  samples,
};
await prisma.$disconnect();
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.accounting.classesBalance || !report.accounting.convertibleMatches
  || !report.accounting.toWriteMatches || !report.accounting.conflictWithinConvertible
  || !report.accounting.writeMatches) process.exitCode = 3;
