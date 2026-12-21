/**
 * Which readings may be believed, and which distance to print.
 *
 * A device without a fix sends its position as 0,0. The point is real to the device and meaningless
 * on the map, and a report that trusts it draws a leg to the Gulf of Guinea and back: AWCIT_1 did
 * exactly that, and one day of driving read 6,133 km at an average of 6,349 km/h instead of the
 * 582.92 km its own odometer counted.
 *
 * Two rules follow. A reading that cannot be a position is dropped before anything is measured, and
 * a step between two readings that no vehicle could have made is not counted as distance. Then, when
 * the device sends an odometer, the odometer is the distance: it is what the vehicle counted itself,
 * and it does not care how many readings the GPS threw away.
 */

/** Nothing on a road averages this, so a step that implies more is a bad reading, not a drive. */
export const MAX_PLAUSIBLE_SPEED_KMH = 250;

/** A reading at 0,0 is a device without a fix; out-of-range degrees are not a place either. */
export function isPlausiblePosition(lat: number, lon: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (lat === 0 && lon === 0) return false;
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/**
 * The metres a step may count, given how long it took: the step itself when a vehicle could have
 * made it, nothing when it could not. A reading pair across a tunnel, a reboot or a lost fix is a
 * gap in the trace, and a gap is not a distance.
 */
export function plausibleStepMetres(metres: number, seconds: number): number {
  if (!(metres > 0) || !(seconds > 0)) return 0;
  const kmh = metres / 1000 / (seconds / 3600);
  // A step exactly at the ceiling is a step: the comparison allows for the last bit of the division.
  return kmh - MAX_PLAUSIBLE_SPEED_KMH > 1e-6 ? 0 : metres;
}

/**
 * The distance between two odometer readings, in metres, or null when the pair cannot be believed.
 * The device writes the counter in kilometres. A counter that went backwards was reset or replaced,
 * and the positions are the better answer for that stretch.
 */
export function odometerMetres(start: number | null, end: number | null): number | null {
  if (start === null || end === null) return null;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const delta = end - start;
  if (delta <= 0) return null;
  return delta * 1000;
}
