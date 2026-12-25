// The scenario matrix. One line per scenario; harness.mjs runs them in order and report.mjs turns
// the results into a table.
//
// Durations here are the ones that fit a short run on a small machine. For a real sizing table raise
// `duration` to at least 300 s per cell so the numbers are steady-state rather than warm-up, and use
// an outage long enough to match the replay window you intend to promise.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Resolved from this file, so a scenario runs from any checkout: three levels up is the repository root.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Stops the ingest process (so the forward endpoint is down), waits, brings it back with replay on,
 * and asks for a recovery pass. This is the acceptance case: positions keep arriving at Traccar while
 * our API is down, and the replay job has to recover every one of them.
 */
async function stopIngestAndRecover(seconds) {
  execFileSync('pkill', ['-f', 'apps/ingest/dist/main.js']);
  await sleep(seconds * 1000);
  execFileSync('bash', [
    '-c',
    `cd ${repoRoot} && DATABASE_URL=postgresql://awcit:awcit@localhost:5433/awcit_load_test ` +
      'FORWARD_SECRET=local-dev-secret FORWARD_PORT=15038 INGEST_PORT=15037 REPLAY_ENABLED=1 ' +
      'TRACCAR_TOKEN=local-service-token REPLAY_INTERVAL_SECONDS=3600 REPLAY_LOOKBACK_MINUTES=60 ' +
      'GEOCODE_ENABLED=0 setsid nohup node apps/ingest/dist/main.js >> /tmp/ingest.log 2>&1 < /dev/null &',
  ]);
  await sleep(5000);
  const res = await fetch('http://127.0.0.1:15038/ingest/replay', {
    method: 'POST',
    headers: { 'x-awcit-forward-secret': 'local-dev-secret' },
  });
  const summary = await res.json();
  return { stoppedForSeconds: seconds, replay: summary };
}

/** Restarts Traccar in the middle of a run, as a container restart would. */
async function restartTraccar() {
  execFileSync('pkill', ['-f', 'tracker-server.jar']);
  await sleep(2000);
  execFileSync('bash', [
    '-c',
    'cd /home/sandbox/traccar && setsid nohup /home/sandbox/tools-bin/jdk-21.0.13.1+2-jre/bin/java -Xmx512m ' +
      '-jar tracker-server.jar conf/local.xml >> /tmp/trtest/traccar.log 2>&1 < /dev/null &',
  ]);
  await sleep(25000);
  return { restartedAt: new Date().toISOString() };
}

export const scenarios = [
  {
    name: 'steady-100-30',
    devices: 100,
    interval: 30,
    duration: 60,
    notes: '100 vehicles reporting every 30 s, the normal Teltonika setting while moving.',
  },
  {
    name: 'steady-500-30',
    devices: 500,
    interval: 30,
    duration: 60,
    notes: '500 vehicles at 30 s.',
  },
  {
    name: 'steady-1000-30',
    devices: 1000,
    interval: 30,
    duration: 60,
    notes: '1000 vehicles at 30 s: the first-year target.',
  },
  {
    name: 'steady-100-10',
    devices: 100,
    interval: 10,
    duration: 60,
    notes: '100 vehicles at 10 s: three times the load of the default setting.',
  },
  {
    name: 'steady-500-10',
    devices: 500,
    interval: 10,
    duration: 60,
    notes: '500 vehicles at 10 s.',
  },
  {
    name: 'steady-1000-10',
    devices: 1000,
    interval: 10,
    duration: 60,
    notes: '1000 vehicles at 10 s: 100 positions per second.',
  },
  {
    name: 'outage-api-40',
    devices: 200,
    interval: 10,
    duration: 60,
    notes: 'Forward endpoint down for 30 s under load, then replay recovers every position.',
    during: async () => stopIngestAndRecover(30),
  },
  {
    name: 'restart-traccar',
    devices: 300,
    interval: 10,
    duration: 80,
    notes: 'Traccar restarted while positions are arriving.',
    during: async () => restartTraccar(),
  },
  {
    name: 'herd-500',
    devices: 500,
    interval: 30,
    duration: 60,
    buffered: 60,
    notes: 'Every device reconnects at once and sends the records it buffered while offline.',
  },
];
