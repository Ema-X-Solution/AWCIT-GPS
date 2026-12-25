// Runs one device-layer scenario and records what it cost.
//
// A scenario is a line in matrix.mjs. For each one this:
//   1. clears the load database's positions and reads the ingest counters,
//   2. starts the simulator (N fake trackers at the configured interval),
//   3. samples CPU, memory and disk I/O of Traccar, the ingest process and PostgreSQL every 2 s,
//   4. waits until the database stops growing, then counts what arrived and pairs send times with
//      received_at for latency,
//   5. writes one JSON file per scenario. report.mjs turns the set into a table.
//
// Everything is measured on this machine, against the local Traccar and a local PostgreSQL. Nothing
// touches the AWCIT server.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

const OUT_DIR = process.env.LOADTEST_OUT ?? '/tmp/loadtest';
const DB_URL = process.env.LOADTEST_DATABASE_URL ?? 'postgresql://awcit:awcit@localhost:5433/awcit_load_test';
// The harness TRUNCATEs positions between scenarios: only a local _test database.
assertTestDatabaseUrl(DB_URL, 'LOADTEST_DATABASE_URL');
const FORWARD_URL = process.env.LOADTEST_FORWARD_URL ?? 'http://127.0.0.1:15038';
const FORWARD_SECRET = process.env.FORWARD_SECRET ?? 'local-dev-secret';
const TRACCAR_PID_MATCH = process.env.LOADTEST_TRACCAR_MATCH ?? 'tracker-server.jar';
const INGEST_PID_MATCH = process.env.LOADTEST_INGEST_MATCH ?? 'apps/ingest/dist/main.js';
const SAMPLE_MS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(sql) {
  return execFileSync('psql', [DB_URL, '-t', '-A', '-c', sql], { encoding: 'utf8' }).trim();
}

function pgrep(match) {
  try {
    return execFileSync('pgrep', ['-f', match], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}

/** Clock ticks per second, for turning /proc/<pid>/stat into seconds of CPU. */
const HZ = 100;

/** Cumulative CPU seconds and bytes of disk I/O for a set of processes. */
function processUsage(pids) {
  let cpuSeconds = 0;
  let rssKb = 0;
  let readBytes = 0;
  let writeBytes = 0;
  for (const pid of pids) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
      cpuSeconds += (Number(stat[13]) + Number(stat[14])) / HZ;
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const rss = /VmRSS:\s+(\d+) kB/.exec(status);
      if (rss) rssKb += Number(rss[1]);
      const io = readFileSync(`/proc/${pid}/io`, 'utf8');
      readBytes += Number(/read_bytes:\s+(\d+)/.exec(io)?.[1] ?? 0);
      writeBytes += Number(/write_bytes:\s+(\d+)/.exec(io)?.[1] ?? 0);
    } catch {
      // a process that ended between pgrep and the read
    }
  }
  return { cpuSeconds, rssMb: rssKb / 1024, readBytes, writeBytes };
}

async function counters() {
  const res = await fetch(`${FORWARD_URL}/metrics`, { headers: { 'x-awcit-forward-secret': FORWARD_SECRET } });
  if (!res.ok) throw new Error(`metrics HTTP ${res.status}`);
  return res.json();
}

function dbSizeMb() {
  return Number(psql("SELECT pg_database_size(current_database())/1024/1024"));
}

function positionCount() {
  return Number(psql('SELECT count(*) FROM positions'));
}

/** Runs the simulator and resolves with its own summary. */
function runSimulator(scenario, samplesPath) {
  return new Promise((resolve, reject) => {
    const args = [
      'scripts/loadtest/simulator.mjs',
      '--devices', String(scenario.devices),
      '--interval', String(scenario.interval),
      '--duration', String(scenario.duration),
      '--port', String(scenario.traccarPort ?? 15027),
      '--samples', samplesPath,
      '--report', `${OUT_DIR}/${scenario.name}-sim.json`,
    ];
    if (scenario.buffered) args.push('--buffered', String(scenario.buffered));
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`simulator exited ${code}: ${err.slice(-400)}`));
      const line = out.trim().split('\n').pop() ?? '{}';
      try {
        resolve(JSON.parse(line));
      } catch {
        reject(new Error(`simulator printed no summary: ${out.slice(-200)}`));
      }
    });
  });
}

/** Waits until the position count has not moved for `stableFor` ms. */
async function waitForQuiet(stableFor = 5000, maxMs = 60000) {
  const started = Date.now();
  let last = positionCount();
  let lastChange = Date.now();
  while (Date.now() - started < maxMs) {
    await sleep(500);
    const now = positionCount();
    if (now !== last) {
      last = now;
      lastChange = Date.now();
    } else if (Date.now() - lastChange >= stableFor) {
      return { count: now, settledAfterMs: Date.now() - lastChange };
    }
  }
  return { count: positionCount(), settledAfterMs: -1 };
}

/** Registers exactly `count` simulated devices, so a scenario measures the server and not the
 *  endpoint's rejection path. Devices the simulator will not use are removed. */
function provision(count) {
  psql("DELETE FROM positions WHERE device_id IN (SELECT id FROM devices WHERE imei LIKE '86000000000%')");
  psql("DELETE FROM devices WHERE imei LIKE '86000000000%'");
  psql("DELETE FROM vehicles WHERE name LIKE 'Sim %'");
  psql(
    `INSERT INTO vehicles (name, plate) SELECT 'Sim '||g, 'SIM '||g FROM generate_series(1,${count}) g`,
  );
  psql(
    `INSERT INTO devices (imei, vehicle_id) SELECT '86000000000'||lpad(g::text,4,'0'), v.id ` +
      `FROM generate_series(1,${count}) g JOIN vehicles v ON v.name='Sim '||g`,
  );
  const registered = Number(psql("SELECT count(*) FROM devices WHERE imei LIKE '86000000000%'"));
  if (registered !== count) throw new Error(`provisioned ${registered} devices, expected ${count}`);
}

async function runScenario(scenario) {
  const samplesPath = `${OUT_DIR}/${scenario.name}-samples.csv`;
  rmSync(samplesPath, { force: true });
  provision(scenario.devices);
  psql('TRUNCATE positions');
  const before = await counters();
  const beforeDbMb = dbSizeMb();

  const sampler = [];
  let sampling = true;
  const sampleOnce = () => {
    const traccar = processUsage(pgrep(TRACCAR_PID_MATCH));
    const ingest = processUsage(pgrep(INGEST_PID_MATCH));
    const postgres = processUsage(pgrep('postgres'));
    sampler.push({ at: Date.now(), traccar, ingest, postgres });
  };
  sampleOnce();
  const sampleTimer = setInterval(sampleOnce, SAMPLE_MS);

  // A scenario may restart Traccar or stop the API in the middle; that is what `during` describes.
  let duringResult = null;
  const simPromise = runSimulator(scenario, samplesPath);
  if (scenario.during) duringResult = await scenario.during({ sleep, exec: execFileSync, scenario });

  const sim = await simPromise;
  const quiet = await waitForQuiet();
  clearInterval(sampleTimer);
  sampling = false;
  const after = await counters();
  const afterDbMb = dbSizeMb();

  // Latency: pair each record the simulator sent with the row the database stored. Traccar may
  // adjust a device clock on the way through, so the match is the nearest send time for that IMEI
  // within a few seconds rather than an exact key.
  const sentByImei = new Map();
  if (existsSync(samplesPath)) {
    for (const line of readFileSync(samplesPath, 'utf8').split('\n')) {
      const parts = line.split(',');
      const imei = parts[0];
      const sentAt = parts[2];
      if (!imei || !sentAt) continue;
      if (!sentByImei.has(imei)) sentByImei.set(imei, []);
      sentByImei.get(imei).push(Number(sentAt));
    }
    for (const list of sentByImei.values()) list.sort((a, b) => a - b);
  }
  const rows = psql(
    "SELECT d.imei, (extract(epoch from p.ts) * 1000)::bigint, (extract(epoch from p.received_at) * 1000)::bigint FROM positions p JOIN devices d ON d.id = p.device_id",
  );
  const TOLERANCE_MS = 5000;
  const latencies = [];
  let unmatched = 0;
  for (const row of rows.split('\n').filter(Boolean)) {
    const parts = row.split('|');
    const imei = parts[0];
    const list = sentByImei.get(imei);
    if (!list || list.length === 0) {
      unmatched++;
      continue;
    }
    const target = Number(parts[1]);
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const candidates = [list[lo], list[Math.max(0, lo - 1)]];
    const best = candidates.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
    if (Math.abs(best - target) > TOLERANCE_MS) {
      unmatched++;
      continue;
    }
    latencies.push(Number(parts[2]) - best);
  }
  latencies.sort((a, b) => a - b);
  const pct = (p) => (latencies.length === 0 ? null : latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))]);

  const peak = sampler.reduce(
    (acc, s) => ({
      traccarCpu: Math.max(acc.traccarCpu, s.traccar.cpuSeconds),
      ingestCpu: Math.max(acc.ingestCpu, s.ingest.cpuSeconds),
      postgresCpu: Math.max(acc.postgresCpu, s.postgres.cpuSeconds),
      traccarRssMb: Math.max(acc.traccarRssMb, s.traccar.rssMb),
      ingestRssMb: Math.max(acc.ingestRssMb, s.ingest.rssMb),
      postgresRssMb: Math.max(acc.postgresRssMb, s.postgres.rssMb),
      diskWriteMb: Math.max(acc.diskWriteMb, (s.traccar.writeBytes + s.ingest.writeBytes + s.postgres.writeBytes) / 1024 / 1024),
      diskReadMb: Math.max(acc.diskReadMb, (s.traccar.readBytes + s.ingest.readBytes + s.postgres.readBytes) / 1024 / 1024),
    }),
    { traccarCpu: 0, ingestCpu: 0, postgresCpu: 0, traccarRssMb: 0, ingestRssMb: 0, postgresRssMb: 0, diskWriteMb: 0, diskReadMb: 0 },
  );
  const first = sampler[0];
  const last = sampler[sampler.length - 1];
  const wallSeconds = (last.at - first.at) / 1000 || 1;
  const cpuOf = (key) => Number((((last[key].cpuSeconds - first[key].cpuSeconds) / wallSeconds) * 100).toFixed(1));

  const result = {
    scenario: scenario.name,
    devices: scenario.devices,
    intervalSeconds: scenario.interval,
    durationSeconds: scenario.duration,
    notes: scenario.notes ?? '',
    sent: sim.sent,
    ackedByTraccar: sim.acked,
    reconnects: sim.reconnects,
    receivedByApi: after.received - before.received,
    storedByApi: after.stored - before.stored,
    duplicates: after.duplicate - before.duplicate,
    rejected: after.rejected - before.rejected,
    rowsInDatabase: quiet.count,
    lostBeforeApi: sim.sent - (after.received - before.received),
    lostAfterApi: after.received - before.received - (after.stored - before.stored) - (after.duplicate - before.duplicate) - (after.rejected - before.rejected),
    latencyMs: { p50: pct(50), p95: pct(95), p99: pct(99), max: latencies.length ? latencies[latencies.length - 1] : null, samples: latencies.length, unmatched },
    settleAfterLastSendMs: quiet.settledAfterMs,
    cpuPercent: { traccar: cpuOf('traccar'), ingest: cpuOf('ingest'), postgres: cpuOf('postgres') },
    cpuPercentTotal: Number((cpuOf('traccar') + cpuOf('ingest') + cpuOf('postgres')).toFixed(1)),
    peakRssMb: { traccar: Math.round(peak.traccarRssMb), ingest: Math.round(peak.ingestRssMb), postgres: Math.round(peak.postgresRssMb) },
    diskIoMb: { written: Math.round(peak.diskWriteMb), read: Math.round(peak.diskReadMb) },
    databaseSizeMb: { before: beforeDbMb, after: afterDbMb, growth: afterDbMb - beforeDbMb },
    messagesPerSecond: Number((sim.sent / wallSeconds).toFixed(2)),
    during: duringResult,
  };
  writeFileSync(`${OUT_DIR}/${scenario.name}.json`, JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const only = process.argv[2];
  const { scenarios } = await import('./matrix.mjs');
  const chosen = only ? scenarios.filter((s) => s.name === only) : scenarios;
  for (const scenario of chosen) {
    process.stdout.write(`\n=== ${scenario.name}: ${scenario.devices} devices @ ${scenario.interval}s for ${scenario.duration}s\n`);
    const result = await runScenario(scenario);
    process.stdout.write(
      `${JSON.stringify({
        scenario: result.scenario,
        sent: result.sent,
        received: result.receivedByApi,
        stored: result.storedByApi,
        duplicates: result.duplicates,
        lostBeforeApi: result.lostBeforeApi,
        lostAfterApi: result.lostAfterApi,
        p95: result.latencyMs.p95,
        cpu: result.cpuPercentTotal,
        rssMb: result.peakRssMb,
      })}\n`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
