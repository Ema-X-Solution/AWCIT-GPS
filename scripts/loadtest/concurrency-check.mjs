// One recovery worker against two, from the same starting state, compared by identity.
//
// Running the service twice inside one process proves nothing: the second call sees the first's
// in-flight flag and returns without doing any work. This starts real processes.
//
// What makes the comparison mean something:
//   - both arms start from the same state, cleared rather than inherited, so the second arm is not
//     measured from where the first one finished;
//   - each worker's own summary is captured, and both must have read something, over the same devices;
//   - trips and alerts are compared as identities (vehicle, instants, endpoints), not as counts.
//
// The devices are created for this run and deleted after it, one vehicle each.
//
// Usage: node scripts/loadtest/concurrency-check.mjs [--from ISO --to ISO] [--devices 4] [--db URL]
import { psql, rows, clearDerived, diff, identities, overlappingReads, runWorker, withScope, workerFacts } from './arms.mjs';
import { createScenarioDevices, destroyScenario, insertPositions, scenarioReport } from './scenario.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load_test');
const traccarDb = arg('traccar-db', 'postgresql://awcit:awcit@localhost:5433/traccar');
const deviceCount = Number(arg('devices', 4));
// A historical window by default: hours old, so the live-only rules stay quiet and what is compared
// is trips and positions. The alert scenario is its own run.
const to = new Date(arg('to') ?? Date.now() - 3 * 3_600_000);
const from = new Date(arg('from') ?? to.getTime() - 4 * 3_600_000);

const imeis = Array.from({ length: deviceCount }, (_, i) => `8690000000009${String(10 + i).padStart(2, '0')}`);
// One position a minute across the window, at a steady 60 km/h: a trip, no overspeed.
const points = [];
for (let t = from.getTime(); t < to.getTime(); t += 60_000) points.push({ ts: new Date(t), kmh: 60 });

const scenario = createScenarioDevices({ db, traccarDb, imeis, speedLimitKmh: 80, name: 'Concurrency arm' });
try {
  for (const device of scenario) insertPositions({ traccarDb, traccarDeviceId: device.traccarDeviceId, points });

  const arms = await withScope(db, imeis, async () => {
    // Arm one: a single worker.
    clearDerived(db, imeis);
    const single = [await runWorker({ from: from.toISOString(), to: to.toISOString(), label: 'single' })];
    const singleState = identities(db, imeis);

    // Arm two: two workers, from the same cleared state, so the only difference is the concurrency.
    clearDerived(db, imeis);
    const pair = await Promise.all([
      runWorker({ from: from.toISOString(), to: to.toISOString(), label: 'worker-a' }),
      runWorker({ from: from.toISOString(), to: to.toISOString(), label: 'worker-b' }),
    ]);
    const pairState = identities(db, imeis);
    return { single, singleState, pair, pairState };
  });

  const positionsDiff = diff(arms.singleState.positions, arms.pairState.positions);
  const tripsDiff = diff(arms.singleState.trips, arms.pairState.trips);
  const alertsDiff = diff(arms.singleState.alerts, arms.pairState.alerts);
  const overlap = overlappingReads(arms.pair);
  const facts = [...arms.single, ...arms.pair].map(workerFacts);
  const bothRead = arms.pair.every((w) => (w.summary?.replay?.read ?? 0) > 0);

  const checks = {
    // Two workers that both read the same devices, or it was not two workers.
    bothWorkersRead: bothRead,
    overlappingDevices: overlap.length > 0,
    samePositions: positionsDiff.equal,
    sameTrips: tripsDiff.equal,
    sameAlerts: alertsDiff.equal,
    noDuplicatesInPair: new Set(arms.pairState.positions).size === arms.pairState.positions.length,
    exitsClean: arms.pair.every((w) => w.code === 0),
  };
  const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

  process.stdout.write(
    `${JSON.stringify(
      {
        scenario: 'historical replay, single worker vs two',
        devices: imeis.length,
        window: { from: from.toISOString(), to: to.toISOString() },
        workers: facts,
        overlappingDevices: overlap.length,
        counts: {
          single: {
            positions: arms.singleState.positions.length,
            trips: arms.singleState.trips.length,
            alerts: arms.singleState.alerts.length,
          },
          pair: {
            positions: arms.pairState.positions.length,
            trips: arms.pairState.trips.length,
            alerts: arms.pairState.alerts.length,
          },
        },
        identityDiffs: {
          positions: { onlySingle: positionsDiff.onlyA.length, onlyPair: positionsDiff.onlyB.length },
          trips: { onlySingle: tripsDiff.onlyA.slice(0, 5), onlyPair: tripsDiff.onlyB.slice(0, 5) },
          alerts: { onlySingle: alertsDiff.onlyA.slice(0, 5), onlyPair: alertsDiff.onlyB.slice(0, 5) },
        },
        checks,
        verdict,
      },
      null,
      2,
    )}\n`,
  );
  if (verdict !== 'PASS') process.exitCode = 2;
} finally {
  destroyScenario({ db, traccarDb, devices: scenario });
}
