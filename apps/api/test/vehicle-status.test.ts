import { simExpired, vehicleStatus } from '../src/common/vehicle-status';

const now = new Date('2026-12-08T12:00:00Z');
const fresh = new Date('2026-12-08T11:59:30Z');
const stale = new Date('2026-12-08T11:40:00Z');

test('offline when never seen or stale', () => {
  expect(vehicleStatus({ lastPositionAt: null, lastSpeedKmh: null, ignition: null }, 600, now)).toBe('offline');
  expect(vehicleStatus({ lastPositionAt: stale, lastSpeedKmh: 50, ignition: true }, 600, now)).toBe('offline');
});

test('moving above the speed threshold, whatever the ignition says', () => {
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 40, ignition: true }, 600, now)).toBe('moving');
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 40, ignition: false }, 600, now)).toBe('moving');
});

test('idle when parked with the engine on', () => {
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 0, ignition: true }, 600, now)).toBe('idle');
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 3, ignition: true }, 600, now)).toBe('idle');
});

test('stopped when parked with the engine off or unknown', () => {
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 1, ignition: false }, 600, now)).toBe('stopped');
  expect(vehicleStatus({ lastPositionAt: fresh, lastSpeedKmh: 0, ignition: null }, 600, now)).toBe('stopped');
});

test('a switched-off device wins over everything else', () => {
  const running = { lastPositionAt: fresh, lastSpeedKmh: 60, ignition: true, deviceEnabled: false };
  expect(vehicleStatus(running, 600, now)).toBe('disabled');
  // No device at all is not "disabled": it has simply never reported.
  expect(vehicleStatus({ ...running, deviceEnabled: null }, 600, now)).toBe('moving');
});

test('an expired SIM comes next, and a SIM running out today counts', () => {
  const running = { lastPositionAt: fresh, lastSpeedKmh: 60, ignition: true, deviceEnabled: true };
  expect(vehicleStatus({ ...running, simExpiresAt: new Date('2026-12-07T00:00:00Z') }, 600, now)).toBe('expired');
  expect(vehicleStatus({ ...running, simExpiresAt: new Date('2026-12-08T00:00:00Z') }, 600, now)).toBe('expired');
  expect(vehicleStatus({ ...running, simExpiresAt: new Date('2026-12-09T00:00:00Z') }, 600, now)).toBe('moving');
});

test('simExpired reads the date, not the time of day', () => {
  expect(simExpired(null, now)).toBe(false);
  expect(simExpired(new Date('2026-12-07T23:59:00Z'), now)).toBe(true);
  // Running out today is expired; the day it runs out is still the last valid one.
  expect(simExpired(new Date('2026-12-08T00:00:00Z'), now)).toBe(true);
  expect(simExpired(new Date('2026-12-08T23:00:00Z'), now)).toBe(false);
  expect(simExpired(new Date('2026-12-09T00:00:00Z'), now)).toBe(false);
});
