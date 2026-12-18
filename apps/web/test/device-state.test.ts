import { capacityState, deviceState } from '@/lib/device-state';

/**
 * The states the admin screen shows, pinned at the boundaries Amr named: a device being prepared, a
 * link that failed and is retrying, a linked device that has not called yet, a connected device
 * without a fix, a first valid position, a device whose clock is in the future, and the capacity
 * bands at 80%, 90% and full - including the case where the capacity cannot be read at all.
 */
describe('the device state', () => {
  const base = {
    traccarDeviceId: null as number | null,
    linkAttemptedAt: null as string | null,
    lastSeenAt: null as string | null,
    hasValidFix: false,
  };

  it('starts as preparing before the first link attempt', () => {
    expect(deviceState(base)).toBe('preparing');
  });

  it('reports a failed link that is retrying', () => {
    expect(deviceState({ ...base, linkAttemptedAt: '2026-12-17T08:00:00Z' })).toBe('link-retrying');
  });

  it('is linked and waiting for the first contact', () => {
    expect(deviceState({ ...base, traccarDeviceId: 12 })).toBe('linked-waiting');
  });

  it('is connected and waiting for a valid fix', () => {
    expect(deviceState({ ...base, traccarDeviceId: 12, lastSeenAt: '2026-12-17T08:01:00Z' })).toBe('connected-no-fix');
  });

  it('reports the first valid position', () => {
    expect(deviceState({ ...base, traccarDeviceId: 12, lastSeenAt: '2026-12-17T08:01:00Z', hasValidFix: true }))
      .toBe('first-fix');
  });

  it('does not wait for a Traccar link on a device that never needs one', () => {
    // A direct Teltonika talks to our own listener: it has no Traccar id by design, and reporting
    // "preparing" for a device that is already sending positions is the bug the review named.
    expect(deviceState({ ...base, route: 'direct' })).toBe('linked-waiting');
    expect(deviceState({ ...base, route: 'direct', lastSeenAt: '2026-12-17T08:01:00Z' })).toBe('connected-no-fix');
    expect(deviceState({ ...base, route: 'direct', lastSeenAt: '2026-12-17T08:01:00Z', hasValidFix: true })).toBe('first-fix');
    expect(deviceState({ ...base, route: 'gateway' })).toBe('preparing');
  });

  it('says the clock is wrong even when the device is otherwise connected', () => {
    // A future timestamp is why a position is refused, so it outranks the contact states: reporting
    // "connected, waiting for a fix" would send the installer looking at the antenna instead of the clock.
    expect(deviceState({ ...base, traccarDeviceId: 12, lastSeenAt: '2026-12-17T08:01:00Z', futureTimeRejected: true }))
      .toBe('future-time');
  });
});

describe('the device capacity', () => {
  it('is unknown when either number cannot be read', () => {
    expect(capacityState(null, 500)).toBe('unknown');
    expect(capacityState(120, null)).toBe('unknown');
    expect(capacityState(120, 0)).toBe('unknown');
  });

  it('warns at 80% and 90% and reports a full account at the limit', () => {
    expect(capacityState(399, 500)).toBe('ok');
    expect(capacityState(400, 500)).toBe('warning');
    expect(capacityState(449, 500)).toBe('warning');
    expect(capacityState(450, 500)).toBe('critical');
    expect(capacityState(499, 500)).toBe('critical');
    expect(capacityState(500, 500)).toBe('full');
    expect(capacityState(501, 500)).toBe('full');
  });
});
