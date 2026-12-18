import { NormalizedPosition } from '@awcit/core';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { ForwardRecord } from '../src/forward/traccar-payload';

/**
 * Where the time goes inside one forwarded batch.
 *
 * The 5030 bottleneck could not be attributed: the listener waits for the whole ingest, and the
 * ingest waits for persistence and then for the vehicle update, rules and alerts, so a slow forward
 * read as "the receiver is slow" without saying which stage. These tests pin the breakdown the
 * service must return, and the two counters that keep Traccar's retries apart from our positions: a
 * retried forward is another request for a record we already have, and counting it as a position is
 * how 26,439 timeouts looked larger than the round itself.
 */
const device = {
  id: 'device-1',
  imei: '869000000000555',
  vehicleId: 'vehicle-1',
  enabled: true,
  route: 'gateway',
  protocol: 'gt06',
  traccarDeviceId: 42,
  traccarUniqueId: '869000000000555',
};

function record(fingerprint: string): ForwardRecord {
  const position: NormalizedPosition = {
    timestamp: new Date('2026-12-16T05:00:00Z'),
    latitude: 24.7,
    longitude: 46.7,
    altitude: 0,
    heading: 0,
    satellites: 9,
    speedKmh: 40,
    gpsValid: true,
    attributes: {},
  };
  return { identifier: device.imei, fingerprint, traccarPositionId: null, traccarDeviceId: 42, position };
}

function build() {
  const devices = {
    findByIdentifier: async () => device,
    rememberTraccarId: async () => 'ok' as const,
    touch: async () => undefined,
  };
  // Deduplicating like the real writer does: the same fingerprint twice is one row and one duplicate,
  // which is the case the request/position counters exist to tell apart.
  const seen = new Set<string>();
  const record = (rows: { fingerprint: string }[]) => {
    let inserted = 0;
    for (const row of rows) {
      if (seen.has(row.fingerprint)) continue;
      seen.add(row.fingerprint);
      inserted += 1;
    }
    return { inserted, receipts: inserted };
  };
  // The forward path writes through the coalescer, which calls `saveBatch` with one group per request
  // and expects one outcome per group, in the same order. Same shape as the fake in
  // forward-protocol-check.test.ts, so the counters are told apart the same way in both suites.
  const writer = {
    save: async (_device: unknown, rows: { fingerprint: string }[]) => record(rows),
    saveBatch: async (groups: Array<{ records: { fingerprint: string }[] }>) => groups.map((g) => record(g.records)),
  };
  const state = { update: async () => null };
  const notifier = { vehicleUpdated: async () => undefined };
  const processor = { process: async () => undefined };
  const protocols = { isActive: async () => ({ active: true, reason: null }) };
  const ingest = new ForwardIngest(
    devices as never, writer as never, state as never, notifier as never, processor as never, protocols as never,
  );
  return ingest;
}

describe('the time inside a forwarded batch', () => {
  it('reports a duration for each stage, not just a total', async () => {
    const ingest = build();
    const outcome = await ingest.ingest([record('v2:a')]);
    expect(outcome.stored).toBe(1);
    expect(outcome.timings).toBeDefined();
    for (const stage of ['lookupMs', 'storeMs', 'publishMs', 'totalMs'] as const) {
      expect(typeof outcome.timings![stage]).toBe('number');
      expect(outcome.timings![stage]).toBeGreaterThanOrEqual(0);
    }
    // The total cannot be smaller than a stage it contains.
    expect(outcome.timings!.totalMs).toBeGreaterThanOrEqual(outcome.timings!.storeMs);
  });

  it('keeps requests apart from positions, so a retry is not a second record', async () => {
    const ingest = build();
    await ingest.ingest([record('v2:a')]);
    await ingest.ingest([record('v2:a')]);
    const metrics = ingest.metrics();
    expect(metrics.requests).toBe(2);
    expect(metrics.uniquePositions).toBe(1);
  });

  it('exposes the stage percentiles a capacity decision needs', async () => {
    const ingest = build();
    await ingest.ingest([record('v2:a')]);
    await ingest.ingest([record('v2:b')]);
    const metrics = ingest.metrics();
    for (const key of ['lookupMsP50', 'lookupMsP95', 'storeMsP50', 'storeMsP95', 'publishMsP50', 'publishMsP95'] as const) {
      expect(typeof metrics.timings[key]).toBe('number');
    }
  });
});
