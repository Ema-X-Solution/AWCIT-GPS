import { identifierProblem, inferIdentifierType, normalizeDeviceIdentifier } from '../src/identifier';

describe('device identifiers', () => {
  it('accepts an IMEI and a serial alike', () => {
    expect(identifierProblem('869000000000123')).toBeNull();
    expect(identifierProblem('SN-000123')).toBeNull();
    expect(identifierProblem('000123')).toBeNull();
  });

  it('refuses what is not an identifier', () => {
    expect(identifierProblem('')).not.toBeNull();
    expect(identifierProblem('   ')).not.toBeNull();
    expect(identifierProblem('-000123')).not.toBeNull();
    expect(identifierProblem('has space')).not.toBeNull();
    expect(identifierProblem('a'.repeat(65))).not.toBeNull();
  });

  it('keeps leading zeros in the comparison key', () => {
    expect(normalizeDeviceIdentifier('imei', '000123')).toBe('000123');
    expect(normalizeDeviceIdentifier('imei', '000123')).not.toBe(normalizeDeviceIdentifier('imei', '123'));
  });

  it('keys a serial by its letters, not by its digits', () => {
    expect(normalizeDeviceIdentifier('serial', ' sn-000123 ')).toBe('SN-000123');
    // An all-digit serial keeps every digit, so it can never collide with a shorter one.
    expect(normalizeDeviceIdentifier('serial', '000123')).toBe('000123');
  });

  it('does not read an identifier as a number', () => {
    // The regression this exists for: Number('000123') is 123, and two devices became one.
    const value = '000123';
    expect(String(Number(value))).not.toBe(value);
    expect(normalizeDeviceIdentifier('imei', value)).toBe(value);
  });

  it('infers the type of a value nobody typed a type for', () => {
    expect(inferIdentifierType('869000000000123')).toBe('imei');
    expect(inferIdentifierType('SN-000123')).toBe('serial');
    expect(inferIdentifierType('000123')).toBe('serial');
  });
});
