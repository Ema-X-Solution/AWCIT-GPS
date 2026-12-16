import { DeviceSeenBuffer, MAX_BUFFERED_DEVICES, applyDeviceSeen, reconcileDevices } from '../src/lib/device-updates';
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

  it('never moves last contact backwards when messages arrive out of order', () => {
    const rows = [device('a', '2026-12-16T17:10:00.000Z')];
    // A later message carrying an earlier moment: the column only moves forward.
    const next = applyDeviceSeen(rows, [{ id: 'a', lastSeenAt: '2026-12-16T17:08:00.000Z' }]);
    expect(next).toBe(rows);
    expect(next[0].lastSeenAt).toBe('2026-12-16T17:10:00.000Z');
  });

  it('records a valid fix once a live connection delivers one, and never clears it', () => {
    const rows = [device('a', '2026-12-16T17:10:00.000Z')];
    const withFix = applyDeviceSeen(rows, [{ id: 'a', lastSeenAt: '2026-12-16T17:11:00.000Z', validFix: true }]);
    expect(withFix[0].hasValidFix).toBe(true);
    // A later message without the flag does not take it away.
    const later = applyDeviceSeen(withFix, [{ id: 'a', lastSeenAt: '2026-12-16T17:12:00.000Z' }]);
    expect(later[0].hasValidFix).toBe(true);
  });

  it('does not let a slow fetch put an older last contact back on the row', () => {
    const onScreen = [device('a', '2026-12-16T17:12:00.000Z')];
    // The response was built before the push landed.
    const fetched = [{ ...device('a', '2026-12-16T17:10:00.000Z'), hasValidFix: false }];
    const reconciled = reconcileDevices(onScreen, fetched);
    expect(reconciled[0].lastSeenAt).toBe('2026-12-16T17:12:00.000Z');
  });

  it('takes the fetched list as the truth for everything else', () => {
    const onScreen = [{ ...device('a', '2026-12-16T17:12:00.000Z'), hasValidFix: true, vehicle: { id: 'v1', name: 'Truck' } }];
    const fetched = [{ ...device('a', '2026-12-16T17:10:00.000Z'), vehicle: { id: 'v2', name: 'Other truck' } }];
    const reconciled = reconcileDevices(onScreen, fetched);
    expect(reconciled[0].vehicle?.id).toBe('v2');
    expect(reconciled[0].lastSeenAt).toBe('2026-12-16T17:12:00.000Z');
    // A fix the screen already knows about is not forgotten because the fetch predates it.
    expect(reconciled[0].hasValidFix).toBe(true);
  });

  it('keeps a push for a device the list does not have yet, and applies it when the list arrives', () => {
    const buffer = new DeviceSeenBuffer();
    const at = '2026-12-16T18:00:00.000Z';
    // The push beats the fetch that would have brought the row.
    buffer.record([{ id: 'new', lastSeenAt: at, validFix: true }]);
    expect(buffer.size()).toBe(1);

    const fetched = [device('new', null)];
    const applied = applyDeviceSeen(fetched, buffer.drain());
    expect(applied[0].lastSeenAt).toBe(at);
    expect(applied[0].hasValidFix).toBe(true);
    // Drained: the next fetch does not reapply a stale delta.
    expect(buffer.size()).toBe(0);
    expect(buffer.drain()).toEqual([]);
  });

  it('keeps the later time per device in the buffer and never loses a valid fix', () => {
    const buffer = new DeviceSeenBuffer();
    buffer.record([{ id: 'a', lastSeenAt: '2026-12-16T18:00:00.000Z', validFix: true }]);
    buffer.record([{ id: 'a', lastSeenAt: '2026-12-16T17:59:00.000Z' }]);
    expect(buffer.drain()).toEqual([{ id: 'a', lastSeenAt: '2026-12-16T18:00:00.000Z', validFix: true }]);
  });

  it('takes only the updates the response can apply, and keeps the rest buffered', () => {
    const buffer = new DeviceSeenBuffer();
    buffer.record([
      { id: 'known', lastSeenAt: '2026-12-16T18:00:00.000Z' },
      { id: 'registered-after-the-response', lastSeenAt: '2026-12-16T18:01:00.000Z', validFix: true },
    ]);
    const taken = buffer.take(['known']);
    expect(taken.map((u) => u.id)).toEqual(['known']);
    // The device the response does not contain keeps its update for the fetch that will.
    expect(buffer.size()).toBe(1);
    expect(buffer.take(['registered-after-the-response'])).toEqual([
      { id: 'registered-after-the-response', lastSeenAt: '2026-12-16T18:01:00.000Z', validFix: true },
    ]);
    expect(buffer.size()).toBe(0);
  });

  it('bounds the buffer so a busy fleet cannot grow it without limit', () => {
    const buffer = new DeviceSeenBuffer();
    for (let i = 0; i < MAX_BUFFERED_DEVICES + 25; i++) {
      buffer.record([{ id: `device-${i}`, lastSeenAt: '2026-12-16T18:00:00.000Z' }]);
    }
    expect(buffer.size()).toBe(MAX_BUFFERED_DEVICES);
    const drained = buffer.drain();
    // The oldest are the ones dropped; the newest are the ones still on screen.
    expect(drained.some((u) => u.id === 'device-0')).toBe(false);
    expect(drained.some((u) => u.id === `device-${MAX_BUFFERED_DEVICES + 24}`)).toBe(true);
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
