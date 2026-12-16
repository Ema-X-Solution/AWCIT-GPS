import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * The APN password, encrypted at rest under a key only the deployment holds.
 *
 * Why a key of its own: the password is a credential for the mobile network, not for this system, so
 * it must not be protected by the same secret that signs sessions. `APN_SECRET` is that key, and it is
 * optional - a deployment that has not set one can still register a device without an APN password,
 * and refuses to store one rather than storing it in the clear.
 *
 * AES-256-GCM: authenticated, so a ciphertext edited in the database is rejected on decrypt instead of
 * yielding a different password. The nonce is random per encryption, and the output is one base64
 * string of `iv | tag | ciphertext` so a row carries everything it needs and nothing else.
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A key of exactly 32 bytes derived from the configured secret, so a passphrase of any length works. */
function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

export class ApnSecretMissingError extends Error {
  constructor() {
    super('no APN encryption key is configured (APN_SECRET), so an APN password cannot be stored');
  }
}

/** Encrypts a password for storage. Throws when no key is configured: it is never stored in the clear. */
export function encryptApnPassword(password: string, secret = process.env.APN_SECRET ?? ''): string {
  if (!secret) throw new ApnSecretMissingError();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyFrom(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

/** Decrypts a stored password. Throws when the key is missing or the ciphertext was altered. */
export function decryptApnPassword(stored: string, secret = process.env.APN_SECRET ?? ''): string {
  if (!secret) throw new ApnSecretMissingError();
  const raw = Buffer.from(stored, 'base64');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, keyFrom(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** True when this deployment can store an APN password at all. */
export function apnPasswordSupported(secret = process.env.APN_SECRET ?? ''): boolean {
  return Boolean(secret);
}
