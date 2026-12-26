import { Injectable, Logger } from '@nestjs/common';
import { createPrivateKey, sign } from 'node:crypto';
import { apiConfig } from '../config/api.config';
import { PushMessage, PushOutcome } from './web-push.client';

/**
 * The Firebase registration token inside a web push endpoint, or null when the endpoint is not
 * FCM's.
 *
 * Chrome subscribes at `https://fcm.googleapis.com/fcm/send/<token>`, and that token is the same
 * value FCM's HTTP v1 API takes as `message.token`. Reading it here is what lets one row serve both
 * transports without the browser ever calling Firebase's SDK.
 */
export function fcmTokenFromEndpoint(endpoint: string): string | null {
  const match = /\/fcm\/send\/([^/?#]+)/.exec(endpoint);
  return match ? match[1] : null;
}

const b64url = (value: Buffer): string => value.toString('base64url');

/**
 * Firebase Cloud Messaging, HTTP v1: the transport the Android and iOS apps will use.
 *
 * A service account signs a JWT, the JWT buys an access token from Google, and the access token
 * addresses one message to one registration token. The access token is cached until shortly before
 * it expires: it is good for an hour, and asking for a new one per notification would be a round
 * trip per alert for nothing.
 *
 * Nothing here is attempted unless a project id, a client address and a private key are all
 * configured. Absent, `send` answers `unconfigured` before any request is made.
 */
@Injectable()
export class FcmClient {
  private readonly log = new Logger(FcmClient.name);
  private cached?: { token: string; until: number };

  get configured(): boolean {
    const push = apiConfig.push;
    return Boolean(push.fcmProjectId && push.fcmClientEmail && push.fcmPrivateKey);
  }

  async send(token: string, message: PushMessage, timeoutMs = 5000): Promise<PushOutcome> {
    if (!this.configured) return 'unconfigured';
    if (!token) return 'gone';
    const access = await this.accessToken(timeoutMs);
    if (!access) return 'failed';
    const body = {
      message: {
        token,
        notification: { title: message.title, body: message.body },
        // The click target and the collapse key ride in the webpush block: without it the browser
        // opens a blank page, and two alerts about one vehicle stack instead of replacing.
        ...(message.url || message.tag
          ? { webpush: { ...(message.tag ? { headers: { Topic: message.tag } } : {}), ...(message.url ? { fcm_options: { link: message.url } } : {}) } }
          : {}),
        ...(message.data ? { data: message.data } : {}),
      },
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${apiConfig.push.fcmUrl}/v1/projects/${apiConfig.push.fcmProjectId}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.ok) return 'sent';
      if (res.status === 404) return 'gone';
      // FCM reports a dead registration token as a 400 whose body carries UNREGISTERED. The body is
      // read for that one code and nothing else; it is never logged.
      if (res.status === 400) {
        const text = await res.text().catch(() => '');
        if (text.includes('UNREGISTERED') || text.includes('INVALID_ARGUMENT')) return 'gone';
      }
      if (res.status === 401 || res.status === 403) {
        // The cached access token is the suspect, not the subscription: drop it and let the next
        // alert try again with a fresh one.
        this.cached = undefined;
      }
      this.log.warn(`FCM answered HTTP ${res.status}`);
      return 'failed';
    } catch {
      this.log.warn('FCM did not answer');
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  }

  /** An access token for the messaging scope, reused until a minute before it expires. */
  private async accessToken(timeoutMs: number): Promise<string | null> {
    if (this.cached && this.cached.until > Date.now() + 60_000) return this.cached.token;
    const now = Math.floor(Date.now() / 1000);
    let assertion: string;
    try {
      const header = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
      const claims = b64url(
        Buffer.from(
          JSON.stringify({
            iss: apiConfig.push.fcmClientEmail,
            scope: 'https://www.googleapis.com/auth/firebase.messaging',
            aud: apiConfig.push.oauthUrl,
            iat: now,
            exp: now + 3600,
          }),
        ),
      );
      const signature = sign('sha256', Buffer.from(`${header}.${claims}`), createPrivateKey(apiConfig.push.fcmPrivateKey));
      assertion = `${header}.${claims}.${b64url(signature)}`;
    } catch {
      // A malformed private key is a configuration fault, reported once per attempt and never with
      // the key in the message.
      this.log.warn('the FCM service account key could not be read');
      return null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(apiConfig.push.oauthUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
        signal: controller.signal,
      });
      if (!res.ok) {
        this.log.warn(`the FCM token endpoint answered HTTP ${res.status}`);
        return null;
      }
      const body = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!body.access_token) return null;
      this.cached = { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 };
      return body.access_token;
    } catch {
      this.log.warn('the FCM token endpoint did not answer');
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
