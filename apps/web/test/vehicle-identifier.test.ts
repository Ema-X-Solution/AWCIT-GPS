import { identifierRefused } from '../src/lib/vehicle-identifier';

describe('identifierRefused', () => {
  test('a newly typed identifier is fifteen digits', () => {
    expect(identifierRefused('356938035643809', '')).toBe(false);
    expect(identifierRefused(' 356938035643809 ', '')).toBe(false);
    expect(identifierRefused('35693803564380', '')).toBe(true);
    expect(identifierRefused('356938035643809', 'GV-0042')).toBe(false);
  });

  test('a serial the vehicle already carries does not block the edit', () => {
    expect(identifierRefused('GV-0042', 'GV-0042')).toBe(false);
    expect(identifierRefused('0042', 'GV-0042')).toBe(true);
  });

  test('an empty field is not a malformed one', () => {
    expect(identifierRefused('', 'GV-0042')).toBe(false);
  });
});
