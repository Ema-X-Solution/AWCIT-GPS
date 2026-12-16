import { AttributeValue } from './position';

/**
 * The attribute names our own code reads, and the rule for everything else.
 *
 * A position's attributes are the one place where every device family's own vocabulary arrives: one
 * protocol reports a battery percentage, another a fuel level, another a driver card. Traccar
 * normalises the wire format but not the names, so it is here that a new family either lands on the
 * dashboard or disappears quietly.
 *
 * The rule is: a value we know becomes a named attribute in the unit our core contract uses; a value
 * we do not know is kept under `raw.` with bounds, so a family we onboard later can be mapped from
 * data we already hold instead of from history we never stored.
 */
export const STANDARD_ATTRIBUTES = {
  /** Engine ignition, from the device. Drives the idle/moving state machine. */
  ignition: 'ignition',
  /** Motion, as the device or Traccar reports it. Not part of a record's identity (see position-identity.ts). */
  movement: 'movement',
  /** Vehicle supply in millivolts. */
  externalVoltageMv: 'externalVoltageMv',
  /** Back-up cell in millivolts. */
  batteryVoltageMv: 'batteryVoltageMv',
  /** Battery percentage, 0 to 100. */
  batteryLevelPct: 'batteryLevelPct',
  /** GSM signal strength, in whatever unit the decoder reports (Traccar: dBm). */
  gsmSignal: 'gsmSignal',
  /** Odometer in metres. */
  odometerM: 'odometerM',
  /** Fuel level as a percentage. */
  fuelLevelPct: 'fuelLevelPct',
  /** Fuel volume in litres. */
  fuelLitres: 'fuelLitres',
  /** Driver identifier (card number, iButton id). */
  driverId: 'driverId',
  /** Vehicle identification number. */
  vin: 'vin',
} as const;

export type StandardAttribute = (typeof STANDARD_ATTRIBUTES)[keyof typeof STANDARD_ATTRIBUTES];

/**
 * What a raw attribute bag may hold.
 *
 * A protocol can report a hundred IO elements, and some report a photo as base64 inside the position.
 * Storing that unbounded turns one row into a megabyte, slows every read that touches attributes and
 * puts data in the database that no query will ever use. The bounds below are generous for real IO
 * and strict about the pathological cases.
 */
export const RAW_ATTRIBUTE_LIMITS = {
  /** How many unknown keys are kept. */
  maxKeys: 64,
  maxKeyLength: 64,
  maxValueLength: 128,
  /** The serialised size of the whole raw bag. */
  maxBytes: 4096,
} as const;


/** The size a value actually takes: UTF-8 bytes, which is what the column and the wire carry. */
function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/**
 * Cut a string to at most `maxBytes` of UTF-8 without splitting a character.
 *
 * `slice()` counts UTF-16 code units, so it can cut an emoji in half and leave a lone surrogate in
 * the database. This walks code points and stops before the byte budget would be exceeded.
 */
function truncateToBytes(value: string, maxBytes: number): string {
  let used = 0;
  let out = '';
  for (const ch of value) {
    const size = utf8Bytes(ch);
    if (used + size > maxBytes) break;
    used += size;
    out += ch;
  }
  return out;
}

/**
 * Keys that are never stored raw, whatever their size: media and thumbnails arrive as base64 inside
 * the position and belong in object storage, not in a row the dashboard reads on every map move.
 */
const NEVER_RAW = /^(image|photo|video|audio|voice|media|thumbnail|snapshot)$/i;

export interface RawAttributes {
  /** The kept values, each under `raw.<key>`. */
  values: Record<string, AttributeValue>;
  /** How many keys were dropped: media, too long, not a scalar, or over the count or size bound. */
  dropped: number;
  /** True when the size bound cut the bag short. */
  truncated: boolean;
}

const isScalar = (value: unknown): value is AttributeValue =>
  typeof value === 'number' ? Number.isFinite(value) : typeof value === 'boolean' || typeof value === 'string';

/**
 * Keeps the attributes nobody mapped, under bounds, and says what it dropped.
 *
 * `consumed` is the set of source keys that were already turned into a named attribute; keeping them
 * twice would double the size of every row for no gain.
 */
export function boundedRawAttributes(
  source: Record<string, unknown> | undefined,
  consumed: Iterable<string> = [],
): RawAttributes {
  const values: Record<string, AttributeValue> = {};
  if (!source) return { values, dropped: 0, truncated: false };
  const skip = new Set(consumed);
  let dropped = 0;
  let truncated = false;
  let bytes = 2; // the enclosing braces

  for (const [key, value] of Object.entries(source)) {
    if (skip.has(key)) continue;
    if (NEVER_RAW.test(key)) { dropped++; continue; }
    // Every bound below is in UTF-8 bytes, not string length: `length` counts UTF-16 code units, so an
    // Arabic key is half the size it looks and an emoji is two, and a "4 KB" bag written with
    // `length` can be 12 KB in the column. What the database and the wire carry is bytes.
    if (key.length === 0 || utf8Bytes(key) > RAW_ATTRIBUTE_LIMITS.maxKeyLength) { dropped++; continue; }
    if (!isScalar(value)) { dropped++; continue; }
    if (Object.keys(values).length >= RAW_ATTRIBUTE_LIMITS.maxKeys) { dropped++; truncated = true; continue; }

    let stored: AttributeValue = value;
    if (typeof value === 'string' && utf8Bytes(value) > RAW_ATTRIBUTE_LIMITS.maxValueLength) {
      // Truncated, not dropped: the beginning of a long string is still a fact worth keeping. The cut
      // lands on a character boundary, so a truncated value is never half a character.
      stored = truncateToBytes(value, RAW_ATTRIBUTE_LIMITS.maxValueLength);
      truncated = true;
    }
    const name = `raw.${key}`;
    const cost = utf8Bytes(JSON.stringify(name)) + utf8Bytes(JSON.stringify(stored)) + 2;
    if (bytes + cost > RAW_ATTRIBUTE_LIMITS.maxBytes) { dropped++; truncated = true; continue; }
    bytes += cost;
    values[name] = stored;
  }
  return { values, dropped, truncated };
}

/**
 * A number, or `undefined` when the decoder did not report one.
 *
 * `0` is a value: a battery at 0%, a fuel tank at 0 litres and an odometer at 0 metres are all things
 * a device says. Reading "absent" as zero is the mistake that hides a dead device behind a healthy
 * looking card, and reading zero as absent hides a real one.
 */
export function reportedNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** The same rule for booleans. A missing flag stays missing. */
export function reportedBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

/** The same rule for strings: an empty string is not a value. */
export function reportedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}
