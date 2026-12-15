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
 * `satellites` comes back as given, so a row can say "unknown" instead of inventing a zero.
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
  const satellites = facts.satellites ?? null;
  const known = satellites !== null && Number.isFinite(satellites);
  const hasFix = !(facts.latitude === 0 && facts.longitude === 0);
  const gpsValid = facts.valid !== false && hasFix && (!known || satellites > 0);
  return {
    gpsValid,
    satellites,
    speedKmh: gpsValid ? facts.speedKmh : 0,
  };
}
