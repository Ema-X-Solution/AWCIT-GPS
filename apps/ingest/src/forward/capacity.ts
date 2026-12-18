/**
 * How close a Traccar account is to its device allowance, as a band rather than a number.
 *
 * The allowance is the one limit that fails silently in the wrong direction: a device created in our
 * API is accepted, the Traccar account refuses it, and the operator sees a 201 and a vehicle that
 * never reports. So the interesting moment is not the failure, it is the approach to it - at 80% and
 * 90% there is still time to raise the allowance deliberately instead of discovering it in the field.
 *
 * `limit <= 0` means the allowance is unknown (Traccar's own default for an unconfigured account is 0,
 * which for a non-administrator means "may not create at all"), so the band is `unknown` and nothing
 * is claimed about capacity.
 */
export type CapacityBand = 'unknown' | 'ok' | 'warn80' | 'warn90' | 'full';

export const capacityBand = (used: number, limit: number): CapacityBand => {
  if (!Number.isFinite(limit) || limit <= 0) return 'unknown';
  if (used >= limit) return 'full';
  if (used >= Math.ceil(limit * 0.9)) return 'warn90';
  if (used >= Math.ceil(limit * 0.8)) return 'warn80';
  return 'ok';
};

/** What to tell a person, in one line, for each band. Empty for the bands that need no message. */
export const capacityMessage = (used: number, limit: number, band: CapacityBand): string => {
  switch (band) {
    case 'warn80':
      return `Traccar device allowance ${used}/${limit} (80%): the next devices may be refused; raise the allowance before it fills`;
    case 'warn90':
      return `Traccar device allowance ${used}/${limit} (90%): devices will be refused at ${limit}`;
    case 'full':
      return `Traccar device allowance ${used}/${limit} is full: creating another device will fail until the allowance is raised`;
    default:
      return '';
  }
};
