// Measures what retention costs, on a database you point it at, so the numbers can be re-run.
//
// It loads a month partition with rows shaped like ours, measures table and index size, deletes one
// day's worth by ts, and measures the delete, the vacuum and the size afterwards. Everything it prints
// is measured on this machine; anything else in the report is extrapolation from these numbers.
//
//   node scripts/db/retention-bench.mjs --db postgresql://.../awcit_bench_test --devices 200 --interval 10 --days 3
//   ... [--keep]   (leave the rows in place instead of truncating at the end)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

const require = createRequire(import.meta.url);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const db = arg('db');
if (!db) throw new Error('--db is required');
// This bench TRUNCATEs positions: only a disposable local _test database may be named.
assertTestDatabaseUrl(db, '--db');
const devices = Number(arg('devices', '200'));
const intervalSeconds = Number(arg('interval', '10'));
const days = Number(arg('days', '3'));
const keep = process.argv.includes('--keep');

const psql = (sql) => execFileSync('psql', [db, '-qtA', '-c', sql], { encoding: 'utf8' }).trim();
const sizes = () => psql(`SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) || '|' ||
  pg_size_pretty(sum(pg_relation_size(c.oid))) || '|' || pg_size_pretty(sum(pg_indexes_size(c.oid))) || '|' ||
  round(sum(pg_total_relation_size(c.oid))::numeric / greatest((SELECT count(*) FROM positions), 1), 1)
  FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'positions'::regclass`).split('|');

psql('TRUNCATE positions');
const prefix = `bench${Date.now() % 100000}`;
psql(`INSERT INTO devices (imei, enabled) SELECT '${prefix}' || lpad(g::text, 11, '0'), true
        FROM generate_series(1, ${devices}) g ON CONFLICT (imei) DO NOTHING`);
const perDay = devices * Math.floor(86400 / intervalSeconds);

const rows = [];
for (let day = 0; day < days; day++) {
  const started = Date.now();
  psql(`INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
          gps_valid, attributes, received_at, fingerprint, traccar_position_id, device_time)
        SELECT d.id, null, timestamptz '2027-05-01 00:00:00+00' + (k * interval '${intervalSeconds} seconds') + (${day} * interval '1 day'),
               24.7 + (k % 1000) * 1e-5, 46.6 + (k % 1000) * 1e-5, 60, 48, 10, 9, true,
               jsonb_build_object('ignition', true, 'externalVoltageMv', 12400, 'batteryLevelPct', 85, 'movement', true),
               now(), md5(${day}::text) || md5(k::text) || left(md5(d.id::text), 32), null,
               timestamptz '2027-05-01 00:00:00+00' + (k * interval '${intervalSeconds} seconds') + (${day} * interval '1 day')
          FROM generate_series(1, ${Math.floor(86400 / intervalSeconds)}) k
          CROSS JOIN (SELECT id FROM devices WHERE imei LIKE '${prefix}%' ORDER BY imei) d`);
  rows.push({ day, inserted: perDay, ms: Date.now() - started });
}
psql('ANALYZE positions');
const [total, table, indexes, bytesPerRow] = sizes();

const deleteStart = Date.now();
psql(`DELETE FROM positions WHERE ts < timestamptz '2027-05-02 00:00:00+00'`);
const deleteMs = Date.now() - deleteStart;
const vacuumStart = Date.now();
psql('VACUUM (ANALYZE) positions');
const vacuumMs = Date.now() - vacuumStart;
const [afterTotal] = sizes();

if (!keep) {
  psql('TRUNCATE positions');
  psql(`DELETE FROM devices WHERE imei LIKE '${prefix}%'`);
}

process.stdout.write(`${JSON.stringify({
  database: db.replace(/^.*@/, ''),
  devices, intervalSeconds, days,
  rowsPerDay: perDay,
  load: rows,
  sizeTotal: total, sizeTable: table, sizeIndexes: indexes, bytesPerRow: Number(bytesPerRow),
  deletedRows: perDay,
  deleteMs,
  deleteMicrosecondsPerRow: Number(((deleteMs * 1000) / perDay).toFixed(2)),
  vacuumMs,
  sizeAfterVacuum: afterTotal,
}, null, 2)}\n`);
