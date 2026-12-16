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

  it('drops values that are not scalars instead of stringifying them', () => {
    const { values, dropped } = boundedRawAttributes({ nested: { a: 1 }, list: [1, 2], ok: true });
    expect(values).toEqual({ 'raw.ok': true });
    expect(dropped).toBe(2);
  });
});
