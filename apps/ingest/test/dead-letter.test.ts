import { DeadLetters, boundPayload, redactPayload } from '../src/persistence/dead-letter.service';
import { ForwardIngest } from '../src/forward/forward-ingest.service';

/**
 * Refused data is acknowledged (200, so Traccar does not retry the unretryable) but never silent:
 * it lands in the dead-letter table with its reason, counted by reason, secrets redacted and the
 * payload bounded. A dead-letter write failure must not break the ingest path either.
 */
describe('dead-letter payload handling', () => {
  it('redacts secret-looking keys at any depth', () => {
    expect(redactPayload({ position: { attributes: { deviceAuth: 'x', apnPassword: 'y', ignition: true } } }))
      .toEqual({ position: { attributes: { deviceAuth: '[redacted]', apnPassword: '[redacted]', ignition: true } } });
  });

  it('bounds an oversized payload to a preview', () => {
    const bounded = boundPayload({ blob: 'a'.repeat(100_000) }) as { truncated: boolean; preview: string };
    expect(bounded.truncated).toBe(true);
    expect(bounded.preview.length).toBeLessThanOrEqual(16_384);
  });

  it('counts by reason and survives a write failure', async () => {
    const failing = { ingestDeadLetter: { createMany: async () => { throw new Error('db down'); } } };
    const dead = new DeadLetters(failing as never);
    await expect(dead.record([
      { source: 'forward', identifier: '1', reason: 'unregistered', payload: {} },
      { source: 'forward-parse', identifier: null, reason: 'bad-coordinates', payload: {} },
    ])).resolves.toBeUndefined();
    expect(dead.metrics()).toEqual({
      total: 2,
      byReason: { unregistered: 1, 'bad-coordinates': 1 },
      writeFailures: 2,
    });
  });
});

describe('ForwardIngest rejections are dead-lettered and counted', () => {
  it('an unregistered device is refused, recorded and counted by reason', async () => {
    const recorded: unknown[] = [];
    const dead = { record: async (entries: unknown[]) => { recorded.push(...entries); } };
    const devices = { findByIdentifier: async () => null };
    const ingest = new ForwardIngest(
      devices as never, {} as never, {} as never, {} as never, {} as never,
      { isActive: async () => ({ active: true, reason: null }) } as never,
      dead as never,
    );
    const outcome = await ingest.ingest([{
      identifier: '869000000000999',
      fingerprint: 'v2:test',
      traccarPositionId: null,
      traccarDeviceId: 7,
      position: {
        timestamp: new Date('2026-12-25T00:00:00Z'), latitude: 24.7, longitude: 46.7,
        altitude: 0, heading: 0, satellites: 9, speedKmh: 0, gpsValid: true, attributes: {},
      },
    }]);
    expect(outcome.rejected).toEqual([{ identifier: '869000000000999', reason: 'unregistered', records: 1 }]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ source: 'forward', reason: 'unregistered', identifier: '869000000000999' });
    expect(ingest.metrics().rejectedByReason).toEqual({ unregistered: 1 });
  });
});
