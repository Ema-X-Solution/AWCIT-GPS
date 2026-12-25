// Running recovery workers as separate processes and comparing what they produced by identity.
//
// Two things this exists to get right:
//
// 1. Two arms have to start from the same database state, or the comparison measures the starting
//    point instead of the workers. Every derived row for the scenario's own vehicles is deleted
//    before each arm, so both arms start from the same empty state.
// 2. A comparison of counts hides a swap. Trips, alerts and positions are compared as identities -
//    which vehicle, which instant, which endpoints - so one trip lost and another invented cannot
//    pass as equal totals.
//
// It also captures each worker's own summary: a run where only one of two workers read anything is
// not two workers, and the report has to be able to say so.
import { execFileSync, spawn } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

export const psql = (db, sql) =>
  execFileSync('psql', [db, '-q', '-t', '-A', '-F', '\t', '-c', sql], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();

/** Rows as arrays of columns, with empty result as []. */
export const rows = (db, sql) => {
  const out = psql(db, sql);
  if (!out) return [];
  return out.split('\n').map((line) => line.split('\t'));
};

export const sqlLiteral = (list) => list.map((v) => `'${v.replace(/'/g, "''")}'`).join(',');

/** Only the scenario's devices replay: the worker replays every enabled device, so the rest are off. */
export const withScope = async (db, imeis, fn) => {
  // It flips `enabled` across the fleet table: only a local _test database.
  assertTestDatabaseUrl(db, 'loadtest database');
  const list = sqlLiteral(imeis);
  psql(db, 'DROP TABLE IF EXISTS arm_scope');
  psql(db, 'CREATE TABLE arm_scope AS SELECT id, enabled FROM devices');
  psql(db, `UPDATE devices SET enabled = (imei IN (${list})) WHERE imei ~ '^[0-9]{15}$'`);
  try {
    return await fn();
  } finally {
    psql(db, 'UPDATE devices d SET enabled = s.enabled FROM arm_scope s WHERE s.id = d.id');
    psql(db, 'DROP TABLE IF EXISTS arm_scope');
  }
};

/**
 * The state an arm starts from: everything the workers derive for the scenario's vehicles, gone.
 *
 * A trip belongs to a vehicle, so it is cleared by vehicle; a position and a replay checkpoint belong
 * to a device. The vehicle's cached "last known" fields are written by ingest too, so they are reset
 * as well: otherwise the second arm starts from a state the first one wrote.
 */
export const clearDerived = (db, imeis) => {
  // It deletes positions/trips/alerts: only a local _test database.
  assertTestDatabaseUrl(db, 'loadtest database');
  const list = sqlLiteral(imeis);
  psql(
    db,
    `DELETE FROM alerts a USING devices d WHERE d.vehicle_id = a.vehicle_id AND d.imei IN (${list})`,
  );
  psql(db, `DELETE FROM trips t USING devices d WHERE d.vehicle_id = t.vehicle_id AND d.imei IN (${list})`);
  psql(
    db,
    `DELETE FROM overspeed_state o USING devices d WHERE d.vehicle_id = o.vehicle_id AND d.imei IN (${list})`,
  );
  psql(db, `DELETE FROM positions p USING devices d WHERE d.id = p.device_id AND d.imei IN (${list})`);
  psql(db, `DELETE FROM device_replay_state s USING devices d WHERE d.id = s.device_id AND d.imei IN (${list})`);
  psql(
    db,
    `UPDATE vehicles v SET last_lat = NULL, last_lon = NULL, last_speed_kmh = NULL, last_heading = NULL,
       last_position_at = NULL, ignition = NULL, last_attributes = NULL, last_address = NULL, last_address_at = NULL
     FROM devices d WHERE d.vehicle_id = v.id AND d.imei IN (${list})`,
  );
};

/** What the arm produced, as identities. */
export const identities = (db, imeis) => {
  const list = sqlLiteral(imeis);
  const positions = rows(
    db,
    `SELECT d.imei, extract(epoch FROM p.ts)::bigint, p.fingerprint FROM positions p
       JOIN devices d ON d.id = p.device_id WHERE d.imei IN (${list}) ORDER BY 1, 2`,
  ).map(([imei, ts, fingerprint]) => `${imei}|${ts}|${fingerprint}`);
  const trips = rows(
    db,
    `SELECT t.vehicle_id, extract(epoch FROM t.started_at)::bigint,
            coalesce(extract(epoch FROM t.ended_at)::bigint, -1),
            round(t.start_lat::numeric, 5), round(t.start_lon::numeric, 5),
            round(t.distance_m::numeric, 1)
       FROM trips t JOIN devices d ON d.vehicle_id = t.vehicle_id
      WHERE d.imei IN (${list}) ORDER BY 1, 2`,
  ).map((r) => r.join('|'));
  const alerts = rows(
    db,
    `SELECT a.vehicle_id, a.type::text, extract(epoch FROM a.occurred_at)::bigint,
            round(coalesce(a.lat, 0)::numeric, 5), round(coalesce(a.lon, 0)::numeric, 5)
       FROM alerts a JOIN devices d ON d.vehicle_id = a.vehicle_id
      WHERE d.imei IN (${list}) ORDER BY 1, 3`,
  ).map((r) => r.join('|'));
  return { positions, trips, alerts };
};

const countBy = (list) => {
  const map = new Map();
  for (const k of list) map.set(k, (map.get(k) ?? 0) + 1);
  return map;
};

/** Identities that differ between two arms, in both directions. */
export const diff = (a, b) => {
  const left = countBy(a);
  const right = countBy(b);
  const onlyA = [];
  const onlyB = [];
  for (const [k, n] of left) {
    const m = right.get(k) ?? 0;
    for (let i = m; i < n; i++) onlyA.push(k);
  }
  for (const [k, n] of right) {
    const m = left.get(k) ?? 0;
    for (let i = m; i < n; i++) onlyB.push(k);
  }
  return { onlyA, onlyB, equal: onlyA.length === 0 && onlyB.length === 0 };
};

/** One recovery worker in its own process, with the summary it printed for itself. */
export const runWorker = ({ from, to, label, env }) =>
  new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(
      process.execPath,
      ['apps/ingest/dist/forward/replay-backfill.js', '--json', '--no-link', '--from', from, '--to', to],
      { cwd: process.cwd(), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('exit', (code) => {
      // The summary is the last line that parses and carries a replay block; the logs above it are
      // not JSON and are ignored.
      let summary = null;
      for (const line of stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && parsed.replay) summary = parsed;
        } catch {
          /* a log line that happens to start with a brace */
        }
      }
      resolve({ label, code, ms: Date.now() - started, summary, stderr: stderr.trim().split('\n').slice(-3).join('\n') });
    });
  });

export const workerFacts = (worker) => ({
  label: worker.label,
  exit: worker.code,
  ms: worker.ms,
  read: worker.summary?.replay?.read ?? 0,
  stored: worker.summary?.replay?.stored ?? 0,
  duplicate: worker.summary?.replay?.duplicate ?? 0,
  attempted: worker.summary?.replay?.attemptedIds?.length ?? 0,
  devices: worker.summary?.replay?.attemptedIds ?? [],
  stderr: worker.stderr || undefined,
});

/** Devices both workers actually read, which is what "they ran concurrently" has to mean. */
export const overlappingReads = (workers) => {
  const [a, b] = workers.map((w) => new Set(w.summary?.replay?.attemptedIds ?? []));
  return [...a].filter((id) => b.has(id));
};
