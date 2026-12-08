import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Secrets the api has to give back to a device (a camera's FTP password, for one)
 * cannot be hashed, so they are encrypted with AES-256-GCM under a key derived from
 * the environment. Nothing here is ever logged or returned in clear.
 */
const KEY_ENV = 'FTP_SECRET_KEY';

function key(): Buffer {
  const secret = process.env[KEY_ENV] ?? '';
  if (!secret) throw new Error(`${KEY_ENV} is not set, so secrets cannot be stored`);
  // A fixed salt is fine here: the input is a long random-looking deployment secret.
  return scryptSync(secret, 'awcit-secret-v1', 32);
}

/** "iv.tag.ciphertext", all base64: one string column holds the whole secret. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

/** The clear secret, for a command that has to talk to the device. */
export function decryptSecret(stored: string): string {
  const [ivPart, tagPart, bodyPart] = stored.split('.');
  if (!ivPart || !tagPart || !bodyPart) throw new Error('stored secret is malformed');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivPart, 'base64'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(bodyPart, 'base64')), decipher.final()]).toString('utf8');
}
