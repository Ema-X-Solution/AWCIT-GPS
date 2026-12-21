import { apiConfig } from '../src/config/api.config';
import { vehicleStatus } from '../src/common/vehicle-status';

/**
 * The two windows that decide a vehicle's state, checked against the real deployment defaults and
 * against the live case that exposed them.
 *
 * AWCIT_1 reports every ten minutes when it is parked (16:38:31, 16:48:31, 16:58:31 on 2026-12-21).
 * With the old 600 s offline window the vehicle was offline from one second after its cutoff until
 * the next record landed, which on the live table was a minute of "مفصول" every ten minutes on a
 * tracker that had never stopped calling.
 */
const REPORT_PERIOD_SECONDS = 600;
const parked = (lastPositionAt: Date) => ({ lastPositionAt, lastSpeedKmh: 0, ignition: false });

test('the connection window is never shorter than the offline window', () => {
  // Otherwise one screen reads the device as present while another reads the vehicle as offline.
  expect(apiConfig.presenceSeconds).toBeGreaterThanOrEqual(apiConfig.offlineAfterSeconds);
});

test('the offline window covers a parked tracker that reports every ten minutes', () => {
  expect(apiConfig.offlineAfterSeconds).toBeGreaterThan(REPORT_PERIOD_SECONDS);
});

test('a parked tracker stays stopped through a whole reporting period', () => {
  const first = new Date('2026-12-21T14:48:31.000Z');
  const justBeforeTheNextRecord = new Date(first.getTime() + (REPORT_PERIOD_SECONDS - 1) * 1000);
  expect(vehicleStatus(parked(first), apiConfig.offlineAfterSeconds, justBeforeTheNextRecord)).toBe('stopped');
});

test('one late or lost record does not turn a healthy vehicle offline', () => {
  const first = new Date('2026-12-21T14:48:31.000Z');
  // The next record arrived a minute late on the live server (ack 16:59:35 for a 16:58:31 record).
  const oneMinuteLate = new Date(first.getTime() + (REPORT_PERIOD_SECONDS + 60) * 1000);
  expect(vehicleStatus(parked(first), apiConfig.offlineAfterSeconds, oneMinuteLate)).toBe('stopped');
});

test('a device that really stops reporting still turns offline', () => {
  const first = new Date('2026-12-21T14:48:31.000Z');
  const pastTheWindow = new Date(first.getTime() + (apiConfig.offlineAfterSeconds + 1) * 1000);
  expect(vehicleStatus(parked(first), apiConfig.offlineAfterSeconds, pastTheWindow)).toBe('offline');
});
