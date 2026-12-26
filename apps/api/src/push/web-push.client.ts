import { Injectable, Logger } from '@nestjs/common';
import { KeyObject, createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from 'node:crypto';
import { apiConfig } from '../config/api.config';

/** What one delivery came to. `gone` is the push service saying that subscription no longer exists. */
export type PushOutcome = 'sent' | 'gone' | 'failed' | 'unconfigured';

/** The two keys a browser generates for itself when it subscribes. */
export interface PushKeys {
  p256dh: string;
  auth: string;
}

/**
 * The words a notification carries, the screen it opens when it is clicked, and the two images the
 * phone draws beside them.
 *
 * `icon` is the picture on the notification itself and `badge` the small monochrome mark in the
 * status bar. Both are paths on the dashboard's own origin: the browser resolves them against the
 * service worker that shows the notification, so the api does not need to know the site's address.
 */
export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
  data?: Record<string, string>;
}

const b64url = (value: Buffer): string => value.toString('base64url');
const unb64url = (value: string): Buffer => Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (key: Buffer, data: Buffer): Buffer => createHmac('sha256', key).update(data).digest();

/**
 * HKDF-Expand (RFC 5869, section 2.3).
 *
 * `crypto.hkdfSync` always runs extract *and* expand; RFC 8291 needs the two halves separately -
 * the pseudo-random key is reused for both the content key and the nonce, so it is expanded twice
 * from one extract and a second extract would derive something else entirely.
 */
function expand(prk: Buffer, info: Buffer, length: number): Buffer {
  const blocks: Buffer[] = [];
  let previous: Buffer = Buffer.alloc(0);
  for (let counter = 1; blocks.reduce((n, b) => n + b.length, 0) < length; counter++) {
    previous = hmac(prk, Buffer.concat([previous, info, Buffer.from([counter])]));
    blocks.push(previous);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

/**
 * One Web Push payload, encrypted the way RFC 8291 says and framed the way RFC 8188 says.
 *
 * The point of the encryption is that the push service carries the notification without being able
 * to read it: only the browser holds the private half of `clientPublic`, so only it can open what is
 * sealed here. `salt` is a parameter rather than a constant so the RFC's own test vector can be
 * replayed in a test; a caller never passes one.
 */
export function encryptPayload(
  plaintext: Buffer,
  clientPublic: Buffer,
  authSecret: Buffer,
  salt: Buffer = randomBytes(16),
): Buffer {
  const ecdh = createECDH('prime256v1');
  const serverPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(clientPublic);
  // The information string is what binds this payload to both keys: an attacker who swaps either
  // one derives a different key and the browser's GCM tag fails.
  const ikm = expand(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), clientPublic, serverPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // 0x02 marks the last record: the padding delimiter every aes128gcm body ends with.
  const sealed = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([serverPublic.length]), serverPublic, sealed]);
}

/** The signing key, from either form an operator can put in a .env file. */
function vapidPrivateKey(raw: string): KeyObject | null {
  if (!raw) return null;
  try {
    if (raw.includes('BEGIN')) return createPrivateKey(raw);
    // The base64url scalar `web-push generate-vapid-keys` prints. A JWK needs the public half too,
    // so it is derived here rather than asked for.
    const scalar = unb64url(raw);
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(scalar);
    const publicKey = ecdh.getPublicKey();
    return createPrivateKey({
      key: { kty: 'EC', crv: 'P-256', d: b64url(scalar), x: b64url(publicKey.subarray(1, 33)), y: b64url(publicKey.subarray(33, 65)) },
      format: 'jwk',
    });
  } catch {
    return null;
  }
}

/**
 * The standard Web Push transport: Chrome's own push service and Firefox's alike.
 *
 * This is the path that reaches both browsers today. Firefox does not deliver through FCM at all -
 * its endpoint belongs to Mozilla - so a design that only spoke FCM would reach Chrome and quietly
 * miss half the operators. What the two share is the standard, not the vendor, and VAPID (RFC 8292)
 * is what lets a push service we have no account with accept our message.
 */
@Injectable()
export class WebPushClient {
  private readonly log = new Logger(WebPushClient.name);
  private key: KeyObject | null | undefined;

  /** Both halves of the key pair and a subject: without them there is nothing to sign a push with. */
  get configured(): boolean {
    return Boolean(apiConfig.push.publicKey && apiConfig.push.subject && this.privateKey());
  }

  private privateKey(): KeyObject | null {
    if (this.key === undefined) this.key = vapidPrivateKey(apiConfig.push.privateKey);
    return this.key;
  }

  async send(endpoint: string, keys: PushKeys | null | undefined, message: PushMessage, timeoutMs = 5000): Promise<PushOutcome> {
    const key = this.privateKey();
    if (!apiConfig.push.publicKey || !apiConfig.push.subject || !key) return 'unconfigured';
    if (!keys?.p256dh || !keys?.auth) {
      this.log.warn('a web subscription has no keys to encrypt to, so nothing was sent');
      return 'failed';
    }
    const body = encryptPayload(Buffer.from(JSON.stringify(message)), unb64url(keys.p256dh), unb64url(keys.auth));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(apiConfig.push.ttlSeconds),
          Authorization: this.authorization(endpoint, key),
        },
        body: new Uint8Array(body),
        signal: controller.signal,
      });
      if (res.ok) return 'sent';
      // 404 and 410 are the push service saying this subscription is finished - the browser was
      // uninstalled, the profile wiped, the permission withdrawn. Any other status is ours to retry.
      if (res.status === 404 || res.status === 410) return 'gone';
      this.log.warn(`the push service answered HTTP ${res.status}`);
      return 'failed';
    } catch {
      // Unreachable, timed out, TLS: one answer, and the caller keeps the subscription.
      this.log.warn('the push service did not answer');
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The VAPID header: a JWT signed with our key, and the public half beside it.
   *
   * `aud` is the push service's own origin, so a message captured on one service cannot be replayed
   * at another. Twelve hours is the longest a push service is required to accept.
   */
  private authorization(endpoint: string, key: KeyObject): string {
    const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const claims = b64url(
      Buffer.from(
        JSON.stringify({
          aud: new URL(endpoint).origin,
          exp: Math.floor(Date.now() / 1000) + 12 * 3600,
          sub: apiConfig.push.subject,
        }),
      ),
    );
    const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
    return `vapid t=${header}.${claims}.${b64url(signature)}, k=${apiConfig.push.publicKey}`;
  }
}
