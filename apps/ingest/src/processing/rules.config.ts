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
  /**
   * Accuracy tab, "detect movement by": when true the ignition flag decides whether the vehicle is
   * moving, and speed is only the fallback for records that carry no ignition bit.
   */
  movingByIgnition: false,
  /**
   * Accuracy tab, "validate the position from the average speed": when true a single noisy speed
   * reading cannot open or close a trip, because the average of the last few readings decides.
   */
  validByAvgSpeed: false,
};
export type Rules = typeof rules;
