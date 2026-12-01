import { vehicleStatus } from '../src/common/vehicle-status';

const now = new Date('2026-12-01T12:00:00Z');
test('offline when never seen or stale', () => {
  expect(vehicleStatus(null, null, 600, now)).toBe('offline');
  expect(vehicleStatus(new Date('2026-12-01T11:40:00Z'), 50, 600, now)).toBe('offline');
});
test('moving vs stopped when fresh', () => {
  const fresh = new Date('2026-12-01T11:59:30Z');
  expect(vehicleStatus(fresh, 40, 600, now)).toBe('moving');
  expect(vehicleStatus(fresh, 1, 600, now)).toBe('stopped');
});
