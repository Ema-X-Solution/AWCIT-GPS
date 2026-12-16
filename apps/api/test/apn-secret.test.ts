import { decryptApnPassword, encryptApnPassword, apnPasswordSupported, ApnSecretMissingError } from '../src/devices/apn-secret';

/**
 * The APN password is a credential for the mobile network, so it is never stored as text and never
 * returned by a route. These tests hold the encryption to that: a round trip, a different ciphertext
 * for the same password (a fresh nonce), a tampered ciphertext refused rather than decrypted, and a
 * deployment without a key refusing to store one at all.
 */
describe('the APN password', () => {
  const KEY = 'test-key-not-a-production-secret';

  it('round-trips a password and never produces the plaintext', () => {
    const stored = encryptApnPassword('apn-pass-123', KEY);
    expect(stored).not.toContain('apn-pass-123');
    expect(decryptApnPassword(stored, KEY)).toBe('apn-pass-123');
  });

  it('encrypts the same password differently each time', () => {
    // A fixed nonce would let two devices with the same APN password be spotted from the dump.
    const a = encryptApnPassword('same-password', KEY);
    const b = encryptApnPassword('same-password', KEY);
    expect(a).not.toBe(b);
    expect(decryptApnPassword(a, KEY)).toBe('same-password');
    expect(decryptApnPassword(b, KEY)).toBe('same-password');
  });

  it('refuses a ciphertext that was altered', () => {
    const stored = encryptApnPassword('apn-pass-123', KEY);
    const bytes = Buffer.from(stored, 'base64');
    bytes[bytes.length - 1] ^= 0xff;
    expect(() => decryptApnPassword(bytes.toString('base64'), KEY)).toThrow();
  });

  it('refuses to store a password when the deployment has no key', () => {
    expect(apnPasswordSupported('')).toBe(false);
    expect(() => encryptApnPassword('apn-pass-123', '')).toThrow(ApnSecretMissingError);
    expect(apnPasswordSupported(KEY)).toBe(true);
  });
});
