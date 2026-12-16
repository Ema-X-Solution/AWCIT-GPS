import {
  RAW_ATTRIBUTE_LIMITS,
  boundedRawAttributes,
  reportedBoolean,
  reportedNumber,
  reportedString,
} from '../src/attributes';

/**
 * Zero is a value, absence is not, and the raw bag has a ceiling.
 *
 * These three rules are what decide whether a dead device shows as 0% or as nothing, whether a
 * hundred IO elements turn one position row into a kilobyte, and whether a photo sent inside a
 * position ends up in the database.
 */
describe('reported values', () => {
  it('keeps zero, false and an empty-ish string apart from absence', () => {
    expect(reportedNumber(0)).toBe(0);
    expect(reportedNumber(Number.NaN)).toBeUndefined();
    expect(reportedNumber(undefined)).toBeUndefined();
    expect(reportedNumber('12')).toBeUndefined();

    expect(reportedBoolean(false)).toBe(false);
    expect(reportedBoolean(undefined)).toBeUndefined();
    expect(reportedBoolean('true')).toBeUndefined();

    expect(reportedString(' D-77 ')).toBe('D-77');
    expect(reportedString('   ')).toBeUndefined();
    expect(reportedString(undefined)).toBeUndefined();
  });
});

describe('the raw attribute bag', () => {
  it('keeps what nobody mapped, prefixed, and skips what was already mapped', () => {
    const { values, dropped } = boundedRawAttributes({ alarm: 'sos', input: 3, sat: 9 }, ['sat']);
    expect(values).toEqual({ 'raw.alarm': 'sos', 'raw.input': 3 });
    expect(dropped).toBe(0);
  });

  it('never stores media, whatever its size', () => {
    const { values, dropped } = boundedRawAttributes({
      image: 'data:image/jpeg;base64,AAAA',
      thumbnail: 'AAAA',
      photo: 'AAAA',
      voice: 'AAAA',
      alarm: 'sos',
    });
    expect(values).toEqual({ 'raw.alarm': 'sos' });
    expect(dropped).toBe(4);
  });

  it('bounds the count, the key length, the value length and the whole bag', () => {
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
    const { values, truncated } = boundedRawAttributes(many);
    expect(Object.keys(values)).toHaveLength(RAW_ATTRIBUTE_LIMITS.maxKeys);
    expect(truncated).toBe(true);

    const longKey = 'x'.repeat(RAW_ATTRIBUTE_LIMITS.maxKeyLength + 1);
    expect(boundedRawAttributes({ [longKey]: 1 }).values).toEqual({});

    const longValue = 'v'.repeat(RAW_ATTRIBUTE_LIMITS.maxValueLength + 50);
    const cut = boundedRawAttributes({ note: longValue });
    expect((cut.values['raw.note'] as string).length).toBe(RAW_ATTRIBUTE_LIMITS.maxValueLength);
    expect(cut.truncated).toBe(true);

    const wide = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, 'v'.repeat(120)]));
    const bounded = boundedRawAttributes(wide);
    const bytes = Buffer.byteLength(JSON.stringify(bounded.values));
    expect(bytes).toBeLessThanOrEqual(RAW_ATTRIBUTE_LIMITS.maxBytes);
    expect(bounded.dropped).toBeGreaterThan(0);
  });

  it('measures the bounds in UTF-8 bytes, not in string length', () => {
    // Arabic is two bytes per letter and Chinese three, so `length` undercounts both: a bag that
    // passes a length-based check can be three times the size it was supposed to be. The value bound
    // is 128 bytes, so 64 Arabic letters fit and 65 do not.
    expect(Buffer.byteLength('م'.repeat(64), 'utf8')).toBe(128);
    const fits = boundedRawAttributes({ note: 'م'.repeat(64) });
    expect(fits.values['raw.note']).toBe('م'.repeat(64));
    expect(fits.truncated).toBe(false);

    const over = boundedRawAttributes({ note: 'م'.repeat(65) }); // 130 bytes
    expect(Buffer.byteLength(over.values['raw.note'] as string, 'utf8')).toBeLessThanOrEqual(128);
    expect(over.values['raw.note']).toBe('م'.repeat(64));
    expect(over.truncated).toBe(true);

    const chinese = boundedRawAttributes({ note: '车'.repeat(43) }); // 129 bytes
    expect(Buffer.byteLength(chinese.values['raw.note'] as string, 'utf8')).toBeLessThanOrEqual(128);
    expect(chinese.values['raw.note']).toBe('车'.repeat(42)); // 126 bytes

    // A key is measured the same way: 32 Arabic letters are 64 bytes, which fits; 33 are 66 and do not.
    expect(boundedRawAttributes({ ['م'.repeat(32)]: 1 }).values).toEqual({ ['raw.' + 'م'.repeat(32)]: 1 });
    expect(boundedRawAttributes({ ['م'.repeat(33)]: 1 }).values).toEqual({});

    // The whole bag, measured in bytes.
    const wide = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`k${i}`, 'م'.repeat(40)])); // ~5 KB of Arabic
    const bounded = boundedRawAttributes(wide);
    expect(Buffer.byteLength(JSON.stringify(bounded.values), 'utf8')).toBeLessThanOrEqual(RAW_ATTRIBUTE_LIMITS.maxBytes);
    expect(bounded.dropped).toBeGreaterThan(0);
  });

  it('never leaves half a character when it truncates', () => {
    // An emoji is two UTF-16 code units and four bytes; slice() can split it into a lone surrogate.
    const emoji = '🚚'.repeat(40); // 160 bytes, over the 128-byte bound
    const { values } = boundedRawAttributes({ note: emoji });
    const stored = values['raw.note'] as string;
    expect(Buffer.byteLength(stored, 'utf8')).toBeLessThanOrEqual(RAW_ATTRIBUTE_LIMITS.maxValueLength);
    expect(stored).toBe('🚚'.repeat(32)); // 128 bytes exactly
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(stored)).toBe(false);
  });

  it('drops values that are not scalars instead of stringifying them', () => {
    const { values, dropped } = boundedRawAttributes({ nested: { a: 1 }, list: [1, 2], ok: true });
    expect(values).toEqual({ 'raw.ok': true });
    expect(dropped).toBe(2);
  });
});
