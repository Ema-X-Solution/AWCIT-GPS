import { ElectronBatchOutcome, ElectronSendOutcome } from '../src/electron/electron-client';
import {
  ELECTRON_MOVING_GAP_MS,
  ELECTRON_STOPPED_GAP_MS,
  ElectronForwarder,
  ElectronOutboxRow,
  ElectronOutboxStatus,
  ElectronSettlement,
  electronBackoffMs,
  electronGapMs,
  isMoving,
  settlementFor,
  throttleCandidates,
} from '../src/electron/electron-outbox';
import { ElectronEvent } from '../src/electron/electron-payload';

/**
 * The queue's rules, without a database and without a network.
 *
 * The store and the sender are both fakes, so what is asserted here is the part that decides: what is
 * sent, what is retried, what is given up on, and what is never sent twice. The database's own half -
 * the unique key, the SKIP LOCKED claim, the disabled vehicle producing no row - is proved against a
 * real PostgreSQL in electron-outbox.e2e.test.ts.
 */

const NOW = new Date('2026-12-22T00:00:00Z');

const row = (overrides: Partial<ElectronOutboxRow> = {}): ElectronOutboxRow => ({
  id: overrides.id ?? '00000000-0000-0000-0000-000000000001',
  deviceId: '359892000000099',
  unitId: 'SIM-U1',
  ts: new Date('2026-12-21T23:59:00Z'),
  fingerprint: 'v2:abc',
  vehicleId: '22222222-2222-2222-2222-222222222222',
  attempts: 1,
  position: {
    timestamp: new Date('2026-12-21T23:59:00Z'),
    latitude: 24.7136,
    longitude: 46.6753,
    altitude: 12,
    heading: 45,
    satellites: 10,
    speedKmh: 80,
    gpsValid: true,
    attributes: { ignition: true, externalVoltageMv: 13200 },
  },
  ...overrides,
});

/** A store that behaves like the table: a row that is settled leaves the pending set. */
class FakeStore {
  readonly settled: ElectronSettlement[] = [];
  expiredCutoffs: Date[] = [];
  claims: Array<{ limit: number; now: Date }> = [];
  constructor(public pending: ElectronOutboxRow[]) {}

  async claim(limit: number, now: Date): Promise<ElectronOutboxRow[]> {
    this.claims.push({ limit, now });
    return this.pending.slice(0, limit);
  }

  async settle(settlements: ElectronSettlement[]): Promise<number> {
    this.settled.push(...settlements);
    const done = new Set(settlements.filter((s) => s.status !== 'pending').map((s) => s.id));
    const retried = new Map(settlements.filter((s) => s.status === 'pending').map((s) => [s.id, s]));
    this.pending = this.pending
      .filter((r) => !done.has(r.id))
      .map((r) => (retried.has(r.id) ? { ...r, attempts: r.attempts + 1 } : r));
    return settlements.length;
  }

  async expire(cutoff: Date): Promise<number> {
    this.expiredCutoffs.push(cutoff);
    return 0;
  }

  statusOf(id: string): ElectronOutboxStatus | 'unknown' {
    return this.settled.find((s) => s.id === id)?.status ?? 'unknown';
  }
}

class FakeSender {
  batches: ElectronEvent[][] = [];
  constructor(private readonly answer: (events: ElectronEvent[]) => ElectronBatchOutcome) {}
  async sendBatch(events: ElectronEvent[]): Promise<ElectronBatchOutcome> {
    this.batches.push(events);
    return this.answer(events);
  }
}

const accepted = (events: ElectronEvent[]): ElectronBatchOutcome => ({
  outcomes: events.map(() => ({ kind: 'accepted', httpStatus: 202, eventId: 'evt-1' }) as ElectronSendOutcome),
  httpStatus: 202,
});

const build = (store: FakeStore, sender: FakeSender, dryRun = false, batchMax = 1000) =>
  new ElectronForwarder(store, sender, { batchMax, dryRun, now: () => NOW });

describe('one pass', () => {
  it('sends a claimed batch and records each event as sent', async () => {
    const store = new FakeStore([row(), row({ id: '00000000-0000-0000-0000-000000000002' })]);
    const sender = new FakeSender(accepted);
    const result = await build(store, sender).runOnce();

    expect(sender.batches).toHaveLength(1);
    expect(sender.batches[0]).toHaveLength(2);
    expect(result).toMatchObject({ claimed: 2, sent: 2, failed: 0, retried: 0 });
    expect(store.settled.every((s) => s.status === 'sent')).toBe(true);
    expect(store.settled[0].eventId).toBe('evt-1');
  });

  it('never sends the same row twice: a settled row is not in the next pass', async () => {
    const store = new FakeStore([row()]);
    const sender = new FakeSender(accepted);
    const forwarder = build(store, sender);

    await forwarder.runOnce();
    const second = await forwarder.runOnce();

    expect(sender.batches).toHaveLength(1);
    expect(second.claimed).toBe(0);
  });

  it('claims no more than the batch ceiling, which is also the request ceiling', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row({ id: `00000000-0000-0000-0000-0000000000${String(i).padStart(2, '0')}` }));
    const store = new FakeStore(rows);
    const sender = new FakeSender(accepted);
    await build(store, sender, false, 10).runOnce();

    expect(store.claims[0].limit).toBe(10);
    expect(sender.batches[0]).toHaveLength(10);
  });

  it('sweeps the window first: anything past 24 hours is expired, not claimed', async () => {
    const store = new FakeStore([]);
    await build(store, new FakeSender(accepted)).runOnce();

    expect(store.expiredCutoffs).toHaveLength(1);
    expect(store.expiredCutoffs[0].toISOString()).toBe(new Date(NOW.getTime() - 24 * 3600_000).toISOString());
  });

  it('expires a row that is already too old to send, without putting it on the wire', async () => {
    const store = new FakeStore([row({ ts: new Date('2026-12-20T00:00:00Z') })]);
    const sender = new FakeSender(accepted);
    const result = await build(store, sender).runOnce();

    expect(sender.batches).toHaveLength(0);
    expect(result.expired).toBe(1);
    expect(store.statusOf('00000000-0000-0000-0000-000000000001')).toBe('expired');
  });

  it('fails a row whose position is no longer stored, and still sends the rest', async () => {
    const store = new FakeStore([row({ position: null }), row({ id: '00000000-0000-0000-0000-000000000002' })]);
    const sender = new FakeSender(accepted);
    await build(store, sender).runOnce();

    expect(sender.batches[0]).toHaveLength(1);
    expect(store.statusOf('00000000-0000-0000-0000-000000000001')).toBe('failed');
    expect(store.statusOf('00000000-0000-0000-0000-000000000002')).toBe('sent');
  });

  it('fails a row the mapper refuses, and sends the others in the same batch', async () => {
    const store = new FakeStore([row({ deviceId: 'not a valid identifier!' }), row({ id: '00000000-0000-0000-0000-000000000002' })]);
    const sender = new FakeSender(accepted);
    await build(store, sender).runOnce();

    expect(sender.batches[0]).toHaveLength(1);
    expect(store.statusOf('00000000-0000-0000-0000-000000000001')).toBe('failed');
  });
});

describe('a dry run', () => {
  it('prints the exact events and transmits nothing', async () => {
    const lines: string[] = [];
    const store = new FakeStore([row()]);
    const sender = new FakeSender(accepted);
    const forwarder = new ElectronForwarder(store, sender, {
      batchMax: 1000,
      dryRun: true,
      now: () => NOW,
      logger: { log: (m) => lines.push(m), warn: (m) => lines.push(m) },
    });

    const result = await forwarder.runOnce();

    expect(sender.batches).toHaveLength(0);
    expect(result.dryRun).toBe(1);
    expect(store.statusOf('00000000-0000-0000-0000-000000000001')).toBe('dry_run');
    const printed = lines.find((l) => l.startsWith('electron dry-run event: '));
    expect(printed).toBeDefined();
    const event = JSON.parse(printed!.replace('electron dry-run event: ', '')) as ElectronEvent;
    expect(event.device_id).toBe('359892000000099');
    expect(event.event_code).toBe(2);
    expect(event.event_time).toBe(Math.floor(Date.parse('2026-12-21T23:59:00Z') / 1000));
    expect(event.voltage).toBe(13.2);
  });

  it('is what the worker does when nobody has said otherwise', () => {
    // The default lives in the config, not in this class; this asserts the switch is read, not assumed.
    delete process.env.ELECTRON_DRY_RUN;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { electronConfig } = require('../src/electron/electron.config') as typeof import('../src/electron/electron.config');
      expect(electronConfig.dryRun).toBe(true);
      process.env.ELECTRON_DRY_RUN = '0';
      expect(electronConfig.dryRun).toBe(false);
    });
    delete process.env.ELECTRON_DRY_RUN;
  });
});

describe('what an answer means for the row', () => {
  const r = row();

  it('counts a duplicate as done, because the partner already has the event', () => {
    expect(settlementFor(r, { kind: 'duplicate', httpStatus: 409 }, NOW).status).toBe('duplicate');
  });

  it('records a refusal that no retry can change as a failure, not as a retry', () => {
    const invalid = settlementFor(r, { kind: 'rejected', httpStatus: 400, error: 'lat out of range' }, NOW);
    expect(invalid.status).toBe('failed');
    expect(invalid.lastError).toBe('lat out of range');
    expect(invalid.availableAt).toBeUndefined();

    const unauthorized = settlementFor(r, { kind: 'unauthorized', httpStatus: 401 }, NOW);
    expect(unauthorized.status).toBe('failed');
    expect(unauthorized.availableAt).toBeUndefined();
  });

  it('schedules a retry for the two the guide names', () => {
    const throttled = settlementFor(r, { kind: 'retry', httpStatus: 429, error: 'too many attempts' }, NOW);
    expect(throttled.status).toBe('pending');
    expect(throttled.availableAt!.getTime()).toBe(NOW.getTime() + electronBackoffMs(r.attempts));
  });

  it('waits as long as the partner asked, when it asked for longer than our own backoff', () => {
    const unavailable = settlementFor(r, { kind: 'retry', httpStatus: 503, retryAfterMs: 30_000 }, NOW);
    expect(unavailable.availableAt!.getTime()).toBe(NOW.getTime() + 30_000);
    // A shorter one does not shorten our own backoff: their hint is a floor, not a ceiling.
    const short = settlementFor(r, { kind: 'retry', httpStatus: 503, retryAfterMs: 1 }, NOW);
    expect(short.availableAt!.getTime()).toBe(NOW.getTime() + electronBackoffMs(r.attempts));
  });

  it('backs off 1, 2, 4, 8, 16, 32 and then a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 40].map(electronBackoffMs)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000,
    ]);
  });
});

/**
 * The rate the partner asks for: one event per 30 seconds while the vehicle is working, one per hour
 * while it is stationary and switched off. Our devices report every ten seconds, so this is the rule
 * that decides which of those reports the partner ever sees.
 */
describe('the rate rule', () => {
  const at = (seconds: number, overrides: Partial<{ speedKmh: number; ignition: boolean }> = {}) => ({
    ts: new Date(Date.parse('2026-12-22T00:00:00Z') + seconds * 1000),
    fingerprint: `v2:${seconds}`,
    speedKmh: overrides.speedKmh ?? 40,
    ignition: overrides.ignition ?? true,
  });

  it('treats speed or ignition as "the vehicle is on"', () => {
    expect(isMoving({ ts: new Date(), speedKmh: 12, ignition: false })).toBe(true);
    expect(isMoving({ ts: new Date(), speedKmh: 0, ignition: true })).toBe(true);
    expect(isMoving({ ts: new Date(), speedKmh: 0, ignition: false })).toBe(false);
    expect(electronGapMs({ ts: new Date(), speedKmh: 0, ignition: true })).toBe(ELECTRON_MOVING_GAP_MS);
    expect(electronGapMs({ ts: new Date(), speedKmh: 0, ignition: false })).toBe(ELECTRON_STOPPED_GAP_MS);
  });

  it('keeps one event out of two ten seconds apart', () => {
    expect(throttleCandidates([at(0), at(10)], null).map((c) => c.fingerprint)).toEqual(['v2:0']);
  });

  it('keeps both when they are 31 seconds apart', () => {
    expect(throttleCandidates([at(0), at(31)], null).map((c) => c.fingerprint)).toEqual(['v2:0', 'v2:31']);
  });

  it('keeps one event out of two thirty minutes apart while the vehicle is off', () => {
    const stopped = { speedKmh: 0, ignition: false };
    expect(throttleCandidates([at(0, stopped), at(1800, stopped)], null).map((c) => c.fingerprint)).toEqual(['v2:0']);
  });

  it('keeps both when they are 61 minutes apart while the vehicle is off', () => {
    const stopped = { speedKmh: 0, ignition: false };
    expect(throttleCandidates([at(0, stopped), at(3660, stopped)], null).map((c) => c.fingerprint)).toEqual(['v2:0', 'v2:3660']);
  });

  it('measures from the last event already queued, not from now', () => {
    // A backfill of this morning: the previous queued event is 20 s before the first candidate, so the
    // first one is dropped and the one a minute later is kept - the gap is between events, and the
    // clock on the wall plays no part.
    const last = at(-20);
    expect(throttleCandidates([at(0), at(60)], last.ts).map((c) => c.fingerprint)).toEqual(['v2:60']);
    // Nothing queued at all: the first candidate is kept whatever its time.
    expect(throttleCandidates([at(0)], null)).toHaveLength(1);
  });

  it('does not chain a skipped row into the next comparison', () => {
    // Ten-second reports for a minute: the ones at 0, 30 and 60 are kept, the rest are not - a rule
    // that compared each row with the one before it, skipped or not, would drop everything after the
    // first skip and the truck would vanish from the partner's map.
    const kept = throttleCandidates([at(0), at(10), at(20), at(30), at(40), at(50), at(60)], null);
    expect(kept.map((c) => c.fingerprint)).toEqual(['v2:0', 'v2:30', 'v2:60']);
  });

  it('applies the vehicle’s own state at each position', () => {
    // Moving, then stopped: the 30 s rule lets the first two through, and the stopped one at +40 s is
    // dropped because an hour has to pass before the next stopped report.
    const rows = [at(0), at(30), at(40, { speedKmh: 0, ignition: false })];
    expect(throttleCandidates(rows, null).map((c) => c.fingerprint)).toEqual(['v2:0', 'v2:30']);
  });
});
