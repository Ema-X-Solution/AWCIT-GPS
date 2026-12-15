/**
 * What a device is called.
 *
 * Every layer used to assume the identifier was a 15-digit IMEI: the API refused anything else, the
 * forward path parsed it with a digits-only pattern, and the registration form used `\d{15}`. A
 * Teltonika that reports a 15-digit IMEI and a gateway tracker that reports a serial are the same
 * kind of thing to this system: an opaque string a device answers to. These are the rules that say
 * what such a string may look like, in one place, so the API, the forward path and the dashboard
 * cannot drift apart.
 *
 * Two properties are load-bearing:
 *
 *  - the value is never parsed as a number. `000123` and `123` are two devices, and a number would
 *    collapse them into one;
 *  - normalization keeps leading zeros. It is a comparison key, not a value: the row keeps what the
 *    device sent, and only the key is normalized.
 */

/** What kind of identifier a device reports. `imei` is a real IMEI; the others are not renamed to one. */
export type DeviceIdentifierType = 'imei' | 'serial' | 'iccid';

/** Longest identifier accepted. Traccar's own `uniqueid` column is wider than any device sends. */
export const IDENTIFIER_MAX_LENGTH = 64;

/**
 * Letters, digits, and the separators a device or a label uses. It must start with a letter or a
 * digit, which is what keeps a stray space or a quote out of a value that ends up in a hash and a URL.
 */
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** Why this value cannot be a device identifier, or null when it can. */
export function identifierProblem(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return 'is empty';
  if (value.length > IDENTIFIER_MAX_LENGTH) return `is longer than ${IDENTIFIER_MAX_LENGTH} characters`;
  if (!IDENTIFIER_PATTERN.test(value)) {
    return 'may only contain letters, digits, ".", "_", ":" and "-", and must start with a letter or digit';
  }
  return null;
}

export function isDeviceIdentifier(raw: string): boolean {
  return identifierProblem(raw) === null;
}

/**
 * The comparison key for an identifier. Two values with the same key are the same device.
 *
 * An IMEI and an ICCID are digit strings: the key drops the separators a label may carry and keeps
 * every digit, leading zeros included. Anything else is a serial: it keeps its letters, so the key is
 * the value without whitespace, uppercased. A serial that happens to be all digits is normalized as a
 * serial and keeps its leading zeros just the same, which is why the two rules never collide: an
 * all-digit serial and an IMEI of the same digits are the same key, and that is correct - they are
 * the same string a device answers to.
 */
export function normalizeDeviceIdentifier(type: DeviceIdentifierType, raw: string): string {
  const value = raw.trim();
  if (type === 'imei' || type === 'iccid') {
    const digits = value.replace(/[^0-9]/g, '');
    // A value that is not a digit string is not an IMEI, whatever the column says: keying it as one
    // would turn "SN-000123" into "000123" and collide it with a different device.
    if (digits !== '') return digits;
  }
  return value.replace(/\s+/g, '').toUpperCase();
}

/**
 * The identifier type a value implies when nobody has said what it is. All digits and 15 of them is
 * an IMEI, which is what every device registered before identifiers existed is.
 */
export function inferIdentifierType(raw: string): DeviceIdentifierType {
  const value = raw.trim();
  return /^[0-9]{15}$/.test(value) ? 'imei' : 'serial';
}
