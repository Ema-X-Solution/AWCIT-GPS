import { capacityBand, capacityMessage } from '../src/forward/capacity';

/**
 * The device allowance is the limit that fails in the wrong direction: our API accepts the device and
 * Traccar refuses it, so the operator sees success and a vehicle that never reports. These tests pin
 * the bands that warn before that happens, and pin `unknown` for an account whose allowance we cannot
 * read - guessing there would either hide a full account or invent a cap that does not exist.
 */
describe('capacity bands', () => {
  test('an allowance of 0 or less is unknown, never "full"', () => {
    expect(capacityBand(10, 0)).toBe('unknown');
    expect(capacityBand(10, -1)).toBe('unknown');
  });

  test('80% and 90% are reached at the ceiling of the fraction, not below it', () => {
    expect(capacityBand(79, 100)).toBe('ok');
    expect(capacityBand(80, 100)).toBe('warn80');
    expect(capacityBand(89, 100)).toBe('warn80');
    expect(capacityBand(90, 100)).toBe('warn90');
    expect(capacityBand(99, 100)).toBe('warn90');
    expect(capacityBand(100, 100)).toBe('full');
    expect(capacityBand(101, 100)).toBe('full');
  });

  test('a small allowance still bands: 4 of 5 is 80%', () => {
    expect(capacityBand(3, 5)).toBe('ok');
    expect(capacityBand(4, 5)).toBe('warn80');
    expect(capacityBand(5, 5)).toBe('full');
  });

  test('only the bands that need a person produce a message, and it carries both numbers', () => {
    expect(capacityMessage(50, 100, 'ok')).toBe('');
    expect(capacityMessage(50, 100, 'unknown')).toBe('');
    expect(capacityMessage(80, 100, 'warn80')).toContain('80/100');
    expect(capacityMessage(95, 100, 'warn90')).toContain('95/100');
    expect(capacityMessage(100, 100, 'full')).toContain('100/100');
  });
});
