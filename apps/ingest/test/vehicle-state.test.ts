import { VehicleState } from '../src/persistence/vehicle-state.service';

/**
 * What `VehicleState.update` tells its caller it applied.
 *
 * Three call sites decide whether to announce a position from this answer:
 * `forward-ingest.service.ts:357` and `frame-handler.service.ts:107` both announce only
 * `if (latest && ...)`, and the outbox worker reads `applied === null` as "the vehicle already holds
 * something newer, so this position is not news" (outbox-worker.service.ts:114-117).
 *
 * That only works if `update` answers with the record it moved the marker to, and with nothing when the
 * conditional update matched no row. The conditional update is
 * `where: { lastPositionAt: null } OR { lastPositionAt: { lt: latest.timestamp } }`, so a count of 0 is
 * exactly the case where a newer position is already stored.
 */
const record = (iso: string) => ({
  timestamp: new Date(iso), latitude: 31.2, longitude: 29.9, speedKmh: 12, heading: 90,
  altitude: null, satellites: null, gpsValid: true, attributes: {},
}) as never;

const harness = (count: number) => {
  const calls: Array<{ where: unknown }> = [];
  const geocoded: string[] = [];
  const prisma = {
    vehicle: {
      updateMany: async (args: { where: unknown }) => {
        calls.push(args);
        return { count };
      },
    },
  };
  const geocoder = { maybeUpdate: (vehicleId: string) => { geocoded.push(vehicleId); } };
  return { state: new VehicleState(prisma as never, geocoder as never), calls, geocoded };
};

describe('the state update', () => {
  it('answers with the record it moved the marker to', async () => {
    const h = harness(1);
    const applied = await h.state.update('33333333-3333-3333-3333-333333333333', [record('2026-12-18T07:00:00Z')]);
    expect(applied).not.toBeNull();
    expect((applied as unknown as { timestamp: Date }).timestamp.toISOString()).toBe('2026-12-18T07:00:00.000Z');
    expect(h.geocoded).toHaveLength(1);
  });

  it('answers with nothing when the vehicle already holds a newer position, so that position is not announced', async () => {
    const h = harness(0);
    const applied = await h.state.update('33333333-3333-3333-3333-333333333333', [record('2026-12-18T07:00:00Z')]);
    expect(applied).toBeNull();
    expect(h.geocoded).toHaveLength(0);
  });

  it('answers with nothing for a record that has no fix, and never writes one', async () => {
    const h = harness(1);
    const applied = await h.state.update('33333333-3333-3333-3333-333333333333', [{ ...(record('2026-12-18T07:00:00Z') as object), gpsValid: false } as never]);
    expect(applied).toBeNull();
    expect(h.calls).toHaveLength(0);
  });

  it('answers with nothing when the device has no vehicle yet', async () => {
    const h = harness(1);
    expect(await h.state.update(null, [record('2026-12-18T07:00:00Z')])).toBeNull();
    expect(h.calls).toHaveLength(0);
  });

  it('takes the newest valid record of a batch, whatever order the batch arrives in', async () => {
    const h = harness(1);
    const applied = await h.state.update('33333333-3333-3333-3333-333333333333', [
      record('2026-12-18T07:00:20Z'),
      record('2026-12-18T07:00:00Z'),
      record('2026-12-18T07:00:10Z'),
    ]);
    expect((applied as unknown as { timestamp: Date }).timestamp.toISOString()).toBe('2026-12-18T07:00:20.000Z');
  });
});
