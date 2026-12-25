// A deterministic overspeed scenario, run once by a single worker and once by two.
//
// The load dataset holds a constant 32 km/h, so it can never raise an overspeed alert and an "alerts
// matched" line from it would mean nothing. This builds the case the rule is supposed to catch:
//
//   limit 80 km/h, vehicle at 60, then 100 sustained for longer than the rule's 30 s window, back down
//   to 60, then above again. Two episodes, so two alerts - one per episode, not one per reading.
//
// The rule only runs for fresh records (a buffered batch from hours ago must not alert now), so the
// scenario sits in the last few minutes and both arms run inside that freshness window. That is also
// why the scenario sits minutes in the past rather than hours: the run asserts the alert count it
// expects instead of trusting that a quiet result means the rule had nothing to catch.
//
// Usage: node scripts/loadtest/alert-check.mjs [--devices 2] [--db URL]
import { clearDerived, diff, identities, overlappingReads, runWorker, withScope, workerFacts } from './arms.mjs';
import { createScenarioDevices, destroyScenario, insertPositions } from './scenario.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load_test');
const traccarDb = arg('traccar-db', 'postgresql://awcit:awcit@localhost:5433/traccar');
const deviceCount = Number(arg('devices', 2));
const limitKmh = 80;
const expectedPerDevice = 2;

const imeis = Array.from({ length: deviceCount }, (_, i) => `8690000000008${String(10 + i).padStart(2, '0')}`);

/**
 * 10 s apart, two minutes long: 60, then four readings at 100 (the alert lands 30 s into the
 * episode), back to 60, then four more at 100 (a second episode).
 *
 * The instants are fixed once and both arms replay the same window over the same records, so the two
 * arms are comparable record for record. They sit a few minutes in the past: old enough that the run
 * is not racing the clock, recent enough that the live-only rules still apply to them.
 */
const profile = (startMs) => {
  const kmh = [60, 60, 60, 100, 100, 100, 100, 60, 60, 100, 100, 100, 100];
  return kmh.map((v, i) => ({ ts: new Date(startMs + i * 10_000), kmh: v }));
};

const scenario = createScenarioDevices({ db, traccarDb, imeis, speedLimitKmh: limitKmh, name: 'Alert arm' });
try {
  const points = profile(Date.now() - 300_000);
  for (const device of scenario) insertPositions({ traccarDb, traccarDeviceId: device.traccarDeviceId, points });
  const from = new Date(points[0].ts.getTime() - 1000).toISOString();
  const to = new Date(points[points.length - 1].ts.getTime() + 1000).toISOString();

  const arm = async (workers) => {
    // Same records, same window, cleared state: the only thing that differs between the arms is how
    // many workers did the work.
    clearDerived(db, imeis);
    const ran = await Promise.all(workers.map((label) => runWorker({ from, to, label })));
    return { ran, state: identities(db, imeis) };
  };

  const result = await withScope(db, imeis, async () => {
    const single = await arm(['single']);
    const pair = await arm(['worker-a', 'worker-b']);
    return { single, pair };
  });

  const alertsDiff = diff(result.single.state.alerts, result.pair.state.alerts);
  const tripsDiff = diff(result.single.state.trips, result.pair.state.trips);
  const overlap = overlappingReads(result.pair.ran);
  const expected = deviceCount * expectedPerDevice;

  const checks = {
    // The scenario must actually produce alerts, or the comparison is a comparison of nothing.
    scenarioRaisedAlerts: result.single.state.alerts.length === expected,
    pairRaisedSameAlerts: result.pair.state.alerts.length === expected,
    sameAlertIdentities: alertsDiff.equal,
    sameTripIdentities: tripsDiff.equal,
    bothWorkersRead: result.pair.ran.every((w) => (w.summary?.replay?.read ?? 0) > 0),
    overlappingDevices: overlap.length > 0,
    exitsClean: result.pair.ran.every((w) => w.code === 0),
  };
  const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

  process.stdout.write(
    `${JSON.stringify(
      {
        scenario: `overspeed, limit ${limitKmh} km/h, 60 -> 100 sustained -> 60 -> 100 sustained`,
        devices: imeis.length,
        expectedAlertsPerDevice: expectedPerDevice,
        expectedAlerts: expected,
        window: { from, to },
        workers: [...result.single.ran, ...result.pair.ran].map(workerFacts),
        counts: {
          single: {
            positions: result.single.state.positions.length,
            trips: result.single.state.trips.length,
            alerts: result.single.state.alerts.length,
          },
          pair: {
            positions: result.pair.state.positions.length,
            trips: result.pair.state.trips.length,
            alerts: result.pair.state.alerts.length,
          },
        },
        identityDiffs: {
          alerts: { onlySingle: alertsDiff.onlyA.slice(0, 5), onlyPair: alertsDiff.onlyB.slice(0, 5) },
          trips: { onlySingle: tripsDiff.onlyA.length, onlyPair: tripsDiff.onlyB.length },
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
