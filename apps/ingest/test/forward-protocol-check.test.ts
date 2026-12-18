import { NormalizedPosition } from '@awcit/core';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { ForwardRecord } from '../src/forward/traccar-payload';
import { protocolVerdict } from '../src/forward/protocol-check';

/**
 * Which protocol Traccar says it decoded, against the one the device was registered as.
 *
 * The record carries the answer and nothing downstream keeps it, so this is the only moment the
 * comparison can be made. The three verdicts are tested on their own, then through the service with
 * the flag on and off, because "refused" and "stored and counted" are two different behaviours and
 * only one of them is allowed to drop a position.
 */
describe('protocolVerdict', () => {
  it('matches, is absent, or is a mismatch', () => {
    expect(protocolVerdict('gt06', 'gt06')).toBe('match');
    expect(protocolVerdict('gt06', 'GT06')).toBe('match');
    expect(protocolVerdict('gt06', undefined)).toBe('absent');
    expect(protocolVerdict('gt06', '')).toBe('absent');
    expect(protocolVerdict(undefined, 'gt06')).toBe('absent');
    expect(protocolVerdict('gt06', 'teltonika')).toBe('mismatch');
  });
});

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

function record(reportedProtocol?: string): ForwardRecord {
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
  return {
    identifier: device.imei,
    fingerprint: 'v2:test',
    traccarPositionId: null,
    traccarDeviceId: 42,
    reportedProtocol,
    position,
  };
}

function build() {
  const saved: unknown[] = [];
  const devices = {
    findByIdentifier: async () => device,
    rememberTraccarId: async () => 'ok' as const,
    touch: async () => undefined,
  };
  // The forward path writes through the coalescer, which calls `saveBatch` with one group per
  // request and expects one outcome per group, in the same order. The single-request `save` stays
  // here because other paths still use it.
  const record = (rows: unknown[]) => {
    saved.push(...rows);
    return { inserted: rows.length, receipts: rows.length };
  };
  const writer = {
    save: async (_device: unknown, rows: unknown[]) => record(rows),
    saveBatch: async (groups: Array<{ records: unknown[] }>) => groups.map((g) => record(g.records)),
  };
  const state = { update: async () => null };
  const notifier = { vehicleUpdated: async () => undefined };
  const processor = { process: async () => undefined };
  const protocols = { isActive: async () => ({ active: true, reason: null }) };
  const ingest = new ForwardIngest(devices as never, writer as never, state as never, notifier as never, processor as never, protocols as never);
  return { ingest, saved };
}

describe('ForwardIngest protocol check', () => {
  const original = process.env.PROTOCOL_ENFORCEMENT;
  afterEach(() => {
    if (original === undefined) delete process.env.PROTOCOL_ENFORCEMENT;
    else process.env.PROTOCOL_ENFORCEMENT = original;
  });

  it('stores a record whose protocol matches the registered one', async () => {
    const { ingest } = build();
    const outcome = await ingest.ingest([record('gt06')]);
    expect(outcome.stored).toBe(1);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.protocolMismatch).toBe(0);
    expect(outcome.protocolUnknown).toBe(0);
  });

  it('stores a record that names no protocol at all, and counts it', async () => {
    // A missing fact is not a mismatch. Refusing here would drop positions over a diagnostic field.
    const { ingest } = build();
    const outcome = await ingest.ingest([record(undefined)]);
    expect(outcome.stored).toBe(1);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.protocolUnknown).toBe(1);
  });

  it('refuses a GT06 device reporting under another gateway protocol when enforcement is on', async () => {
    process.env.PROTOCOL_ENFORCEMENT = '1';
    const { ingest, saved } = build();
    const outcome = await ingest.ingest([record('teltonika')]);
    expect(outcome.stored).toBe(0);
    expect(outcome.protocolMismatch).toBe(1);
    expect(outcome.rejected).toEqual([{ identifier: device.imei, reason: 'protocol-mismatch', records: 1 }]);
    expect(saved).toEqual([]);
  });

  it('stores the same record and counts it when enforcement is off', async () => {
    process.env.PROTOCOL_ENFORCEMENT = '0';
    const { ingest } = build();
    const outcome = await ingest.ingest([record('teltonika')]);
    expect(outcome.stored).toBe(1);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.protocolMismatch).toBe(1);
  });

  it('keeps the good records of a mixed batch and refuses only the one that disagrees', async () => {
    // One replay window or one forwarder retry can hold a device's records next to a record that
    // arrived under another decoder. Judging the batch as a unit refused the neighbours too, which
    // left a correct position unstored and without a receipt.
    process.env.PROTOCOL_ENFORCEMENT = '1';
    const { ingest, saved } = build();
    const outcome = await ingest.ingest([record('gt06'), record('h02'), record(undefined), record('gt06')]);
    expect(outcome.stored).toBe(3);
    expect(outcome.rejected).toEqual([{ identifier: device.imei, reason: 'protocol-mismatch', records: 1 }]);
    expect(outcome.protocolMismatch).toBe(1);
    expect(outcome.protocolUnknown).toBe(1);
    // The refused record is the only one missing, and the stored three each produced a receipt.
    expect(saved).toHaveLength(3);
    expect(outcome.receipts).toBe(3);
  });

  it('refuses every record of a batch when none of them agrees with the registered protocol', async () => {
    process.env.PROTOCOL_ENFORCEMENT = '1';
    const { ingest, saved } = build();
    const outcome = await ingest.ingest([record('h02'), record('teltonika')]);
    expect(outcome.stored).toBe(0);
    expect(outcome.rejected).toEqual([{ identifier: device.imei, reason: 'protocol-mismatch', records: 2 }]);
    expect(saved).toEqual([]);
    expect(outcome.receipts).toBe(0);
  });

  it('reports the new counters, so a flag that is off still shows what it would refuse', async () => {
    process.env.PROTOCOL_ENFORCEMENT = '0';
    const { ingest } = build();
    await ingest.ingest([record('teltonika')]);
    await ingest.ingest([record(undefined)]);
    expect(ingest.metrics()).toMatchObject({ protocolMismatch: 1, protocolUnknown: 1, stored: 2 });
  });
});
