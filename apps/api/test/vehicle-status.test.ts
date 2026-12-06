import { vehicleStatus } from '../src/common/vehicle-status';

const now = new Date('2026-12-01T12:00:00Z');

test('offline when never seen or stale', () => {
  expect(vehicleStatus(null, null, null, 600, now)).toBe('offline');
  expect(vehicleStatus(new Date('2026-12-01T11:40:00Z'), 50, true, 600, now)).toBe('offline');
});
test('moving above the speed threshold, whatever the ignition says', () => {
  const fresh = new Date('2026-12-01T11:59:30Z');
  expect(vehicleStatus(fresh, 40, true, 600, now)).toBe('moving');
  expect(vehicleStatus(fresh, 40, false, 600, now)).toBe('moving');
});
test('idle when parked with the engine on', () => {
  const fresh = new Date('2026-12-01T11:59:30Z');
  expect(vehicleStatus(fresh, 0, true, 600, now)).toBe('idle');
  expect(vehicleStatus(fresh, 3, true, 600, now)).toBe('idle');
});
test('stopped when parked with the engine off or unknown', () => {
  const fresh = new Date('2026-12-01T11:59:30Z');
  expect(vehicleStatus(fresh, 1, false, 600, now)).toBe('stopped');
  expect(vehicleStatus(fresh, 0, null, 600, now)).toBe('stopped');
});
