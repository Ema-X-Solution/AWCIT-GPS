import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

/**
 * A share link's token, kept so the owner can copy the link again whenever they like.
 *
 * Why encrypted rather than hashed: a hash cannot be turned back into a link, so the screen could only
 * ever show the link once, at the moment it was made. Amr asked for a link that can be copied at any
 * time, which needs the token itself to survive a round trip to the database.
 *
 * Two values are stored, never the token:
 * - `lookup`: an HMAC of the token under `SHARE_TOKEN_KEY`. The public page is opened by token, so the
 *   row has to be findable from it, and an HMAC finds it without the token ever being written down.
 * - `sealed`: AES-256-GCM of the token under the same key. Authenticated, so a ciphertext edited in the
 *   database is refused on decrypt instead of yielding a different link. Random nonce per encryption,
 *   one base64 string of `iv | tag | ciphertext`.
 *
 * The key lives in the environment only. It is never written to the database, and rotating it means
 * re-sealing the tokens (or ending the shares) - a rotation is a migration, not a restart.
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const TOKEN_BYTES = 24;

function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

export class ShareTokenKeyMissingError extends Error {
  constructor() {
    super('no share-link encryption key is configured (SHARE_TOKEN_KEY)');
  }
}

/** The secret this deployment seals tokens with, read at call time so tests can set it. */
const secretOf = (secret?: string) => secret ?? process.env.SHARE_TOKEN_KEY ?? '';

/** A new link token: 24 random bytes, URL-safe. */
export const newShareToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url');

/** The value the row is found by. Deterministic, and useless without the key. */
export function shareTokenLookup(token: string, secret?: string): string {
  const key = secretOf(secret);
  if (!key) throw new ShareTokenKeyMissingError();
  return createHmac('sha256', keyFrom(key)).update(token, 'utf8').digest('hex');
}

/** Encrypts a token for storage. Throws when no key is configured: it is never stored in the clear. */
export function sealShareToken(token: string, secret?: string): string {
  const key = secretOf(secret);
  if (!key) throw new ShareTokenKeyMissingError();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyFrom(key), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

/** Reads a token back. Null when the key is missing or the ciphertext was altered, never a wrong link. */
export function openShareToken(stored: string | null | undefined, secret?: string): string | null {
  if (!stored) return null;
  const key = secretOf(secret);
  if (!key) return null;
  try {
    const raw = Buffer.from(stored, 'base64');
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv(ALGORITHM, keyFrom(key), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** True when this deployment can hand a link back at all. */
export const shareTokenSupported = (secret?: string): boolean => Boolean(secretOf(secret));
