/**
 * Whether one record describes a usable position, and what speed it may keep.
 *
 * Every adapter used to decide this for itself, and they disagreed. The device socket required
 * `satellites > 0` and zeroed the speed when the fix was bad; the Traccar forward required
 * `satellites > 0` too, but a protocol that does not report a satellite count arrived as `sat = 0`
 * and lost every record, while its speed stayed at the device's value. One record therefore had two
 * meanings depending on the path it took, and a protocol without a satellite count could not deliver
 * a position at all.
 *
 * The rule below is the one both paths now share:
 *
 *   - `valid === false` is the device saying the fix is bad, and that is final.
 *   - A missing `valid` is not an opinion either way; it does not make a fix bad.
 *   - A satellite count of zero is no fix. An absent count is an unknown, not a zero: a protocol that
 *     never reports satellites must not be read as one that reported none.
 *   - The coordinate pair (0, 0) is the "no fix" placeholder devices send, and is never a position.
 *   - Speed is only kept for a record with a usable fix. A speed read from a bad fix is noise, and
 *     keeping it on one path only is what made the two paths disagree about the same record.
 *
 * The rule is total: it never calls a record valid on nonsense. A coordinate that is not a finite
 * number, or outside the earth's range, is not a position; a satellite count that is not a whole
 * non-negative number is not a count, and is kept as unknown rather than believed; a speed that is not
 * a finite non-negative number is zero. The adapters reject out-of-range records earlier, with a reason
 * the caller can count (the forward path answers 'bad-coordinates'), and this is the second gate, the
 * one that holds when a caller forgets.
 *
 * `satellites` comes back as given when it is a real count, and null when it is unknown.
 */
export interface FixFacts {
  latitude: number;
  longitude: number;
  speedKmh: number;
  /** Satellites in the fix. `null`/`undefined` means the protocol did not report a count. */
  satellites?: number | null;
  /** The device's own validity flag, when the protocol carries one. */
  valid?: boolean | null;
}

export interface FixVerdict {
  gpsValid: boolean;
  /** The count as given, so an unreported count stays unknown. */
  satellites: number | null;
  /** The record's speed when the fix is usable, zero otherwise. */
  speedKmh: number;
}

export function resolveFix(facts: FixFacts): FixVerdict {
  const satellites = wholeCount(facts.satellites);
  const onEarth = Number.isFinite(facts.latitude) && Number.isFinite(facts.longitude)
    && Math.abs(facts.latitude) <= 90 && Math.abs(facts.longitude) <= 180;
  const hasFix = onEarth && !(facts.latitude === 0 && facts.longitude === 0);
  const gpsValid = facts.valid !== false && hasFix && (satellites === null || satellites > 0);
  const speed = Number.isFinite(facts.speedKmh) && facts.speedKmh > 0 ? facts.speedKmh : 0;
  return {
    gpsValid,
    satellites,
    speedKmh: gpsValid ? speed : 0,
  };
}

/** A satellite count that is a whole, non-negative number; anything else is not a count. */
function wholeCount(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return null;
  return value;
}
