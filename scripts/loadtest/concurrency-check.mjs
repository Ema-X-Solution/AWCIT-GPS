// Two independent recovery workers against one database, compared with a single-worker baseline.
//
// Running the service twice inside one process proves nothing: the second call sees the first's
// in-flight flag and returns without doing any work. This starts real processes.
//
// Usage: node scripts/loadtest/concurrency-check.mjs --from ISO --to ISO [--devices 10] [--db URL]
import { execFileSync, spawn } from 'node:child_process';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const from = arg('from');
const to = arg('to');
const deviceLimit = Number(arg('devices', 10));
const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load');
if (!from || !to) {
  console.error('--from and --to are required');
  process.exit(1);
}

const psql = (sql) => execFileSync('psql', [db, '-t', '-A', '-F', ',', '-c', sql], { encoding: 'utf8' }).trim();

const imeis = psql(`SELECT imei FROM devices WHERE imei ~ '^[0-9]{15}$' ORDER BY imei LIMIT ${deviceLimit}`)
  .split('\n')
  .filter(Boolean);
const list = imeis.map((i) => `'${i}'`).join(',');

const counts = () => {
  const [positions, trips, alerts] = psql(
    `SELECT (SELECT count(*) FROM positions p JOIN devices d ON d.id=p.device_id WHERE d.imei IN (${list})),` +
      ` (SELECT count(*) FROM trips t JOIN vehicles v ON v.id=t.vehicle_id JOIN devices d ON d.vehicle_id=v.id WHERE d.imei IN (${list})),` +
      ` (SELECT count(*) FROM alerts a JOIN devices d ON d.vehicle_id=a.vehicle_id WHERE d.imei IN (${list}))`,
  ).split(',');
  const duplicates = psql(
    `SELECT count(*) FROM (SELECT p.device_id, p.fingerprint FROM positions p JOIN devices d ON d.id=p.device_id` +
      ` WHERE d.imei IN (${list}) GROUP BY 1,2 HAVING count(*)>1) x`,
  );
  return {
    positions: Number(positions),
    trips: Number(trips),
    alerts: Number(alerts),
    duplicates: Number(duplicates),
  };
};

const clear = () => {
  psql(`DELETE FROM positions p USING devices d WHERE d.id=p.device_id AND d.imei IN (${list})`);
  psql(`DELETE FROM device_replay_state s USING devices d WHERE d.id=s.device_id AND d.imei IN (${list})`);
};

const runWorker = () =>
  new Promise((resolve, reject) => {
    const child = spawn(
      'node',
      ['apps/ingest/dist/forward/replay-backfill.js', '--no-link', '--from', from, '--to', to],
      { cwd: process.cwd(), env: process.env, stdio: 'inherit' },
    );
    child.on('exit', (code) => (code === 0 ? resolve(code) : reject(new Error(`worker exited ${code}`))));
  });

// The worker replays every enabled device, so the scenario is scoped by disabling the rest and
// putting their flags back afterwards.
const scope = () => {
  psql('DROP TABLE IF EXISTS concurrency_scope');
  psql('CREATE TABLE concurrency_scope AS SELECT id, enabled FROM devices');
  psql(`UPDATE devices SET enabled = (imei IN (${list})) WHERE imei ~ '^[0-9]{15}$'`);
};
const unscope = () => {
  psql('UPDATE devices d SET enabled = c.enabled FROM concurrency_scope c WHERE c.id = d.id');
  psql('DROP TABLE IF EXISTS concurrency_scope');
};

scope();
try {
  clear();
  await runWorker();
  const baseline = counts();

  clear();
  await Promise.all([runWorker(), runWorker()]);
  const concurrent = counts();

  const verdict =
    concurrent.positions === baseline.positions &&
    concurrent.trips === baseline.trips &&
    concurrent.alerts === baseline.alerts &&
    concurrent.duplicates === 0 &&
    baseline.duplicates === 0
      ? 'PASS'
      : 'FAIL';

  process.stdout.write(
    `${JSON.stringify({ devices: imeis.length, window: { from, to }, baseline, concurrent, verdict }, null, 2)}\n`,
  );
  if (verdict !== 'PASS') process.exitCode = 2;
} finally {
  unscope();
}
