import { applyDeviceSeen } from '../src/lib/device-updates';
import { Device } from '../src/lib/types';

const device = (id: string, lastSeenAt: string | null): Device => ({
  id, imei: id, model: null, protocol: 'gt06', route: 'gateway', vehicleId: null,
  lastSeenAt, enabled: true, vehicle: null, hasValidFix: false,
} as unknown as Device);

/**
 * The devices table follows pushed "last contact" updates instead of polling. What matters is that a
 * row updates in place, and that a push can never invent a row: the list is the server's answer, and a
 * delta applied to a list that is missing the device would draw a row with no vehicle and no fix flag.
 */
describe('applying pushed last-contact updates', () => {
  it('updates the row in place and keeps its position', () => {
    const rows = [device('a', null), device('b', '2026-12-16T10:00:00.000Z'), device('c', null)];
    const next = applyDeviceSeen(rows, [{ id: 'c', lastSeenAt: '2026-12-16T12:00:00.000Z' }]);
    expect(next.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(next[2].lastSeenAt).toBe('2026-12-16T12:00:00.000Z');
    // The untouched rows are the same objects: nothing re-renders that did not change.
    expect(next[0]).toBe(rows[0]);
    expect(next[1]).toBe(rows[1]);
  });

  it('ignores a device the list does not hold', () => {
    const rows = [device('a', null)];
    expect(applyDeviceSeen(rows, [{ id: 'unknown', lastSeenAt: '2026-12-16T12:00:00.000Z' }])).toBe(rows);
  });

  it('returns the same array when nothing actually changed', () => {
    const at = '2026-12-16T12:00:00.000Z';
    const rows = [device('a', at)];
    expect(applyDeviceSeen(rows, [{ id: 'a', lastSeenAt: at }])).toBe(rows);
    expect(applyDeviceSeen(rows, [])).toBe(rows);
  });

  it('applies a batch in one pass', () => {
    const rows = [device('a', null), device('b', null)];
    const next = applyDeviceSeen(rows, [
      { id: 'a', lastSeenAt: '2026-12-16T12:00:00.000Z' },
      { id: 'b', lastSeenAt: '2026-12-16T12:00:01.000Z' },
    ]);
    expect(next.map((r) => r.lastSeenAt)).toEqual(['2026-12-16T12:00:00.000Z', '2026-12-16T12:00:01.000Z']);
  });
});
