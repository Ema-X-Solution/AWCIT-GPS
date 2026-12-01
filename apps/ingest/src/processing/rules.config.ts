/** Tunable numbers for trips and alerts (from the design doc, section 4). */
export const rules = {
  /** Above this speed the vehicle counts as moving. */
  movingSpeedKmh: 5,
  /** Moving this long without a trip starts one. */
  tripStartAfterMs: 60_000,
  /** Stopped this long ends the trip. */
  tripEndAfterStopMs: 5 * 60_000,
  /** Over the limit this long without a break raises an overspeed alert (filters bad readings). */
  overspeedAfterMs: 30_000,
};
export type Rules = typeof rules;
