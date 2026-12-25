/**
 * What a rule asks to happen beside the alert itself: an email, a webhook call, a share email, a
 * command to the device. These settings were stored and shown in the dialog but nothing executed
 * them, so an operator who configured a webhook silently got nothing.
 *
 * The webhook is the dangerous one: its URL is operator-supplied and the ingest would call it from
 * inside the deployment's network. It is guarded like any server-side request forgery surface -
 * http/https only, no credentials in the URL, the hostname resolved and every answer required to
 * be a public address, the connection pinned to a validated address (so a second resolution
 * cannot rebind it to a private one), redirects not followed, a short timeout, and the response
 * body drained without being kept.
 */
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

/** The notification settings of one rule, as the engine and the sweeper read them. */
export interface RuleNotifySettings {
  emailEnabled: boolean;
  emails: string | null;
  webhookEnabled: boolean;
  webhookUrl: string | null;
  webhookTitle: string | null;
  shareEmailEnabled: boolean;
  shareEmails: string | null;
  commandEnabled: boolean;
  commandType: string | null;
}

export const NO_NOTIFICATIONS: RuleNotifySettings = {
  emailEnabled: false, emails: null, webhookEnabled: false, webhookUrl: null, webhookTitle: null,
  shareEmailEnabled: false, shareEmails: null, commandEnabled: false, commandType: null,
};

/** The alert a notification is about. */
export interface AlertNotification {
  alertId: string;
  ruleId: string;
  ruleName: string;
  type: string;
  vehicleId: string;
  occurredAt: Date;
  message: string | null;
  lat: number | null;
  lon: number | null;
  speedKmh: number | null;
  data?: Record<string, unknown> | null;
}

/** Semicolon-separated addresses, as the form collects them, trimmed and de-duplicated. */
export function parseAddresses(value: string | null | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  for (const part of value.split(';')) {
    const address = part.trim();
    if (address && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) seen.add(address);
  }
  return [...seen].slice(0, 20);
}

/** Whether an address is one a webhook must never reach: private, loopback, link-local, reserved. */
export function isNonPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || // this-host, private, loopback
      (a === 100 && b >= 64 && b <= 127) || // CGNAT shared space
      (a === 169 && b === 254) || // link-local (cloud metadata lives here)
      (a === 172 && b >= 16 && b <= 31) || // private
      (a === 192 && b === 0) || (a === 192 && b === 88) || // IETF special / 6to4 relay anycast
      (a === 192 && b === 168) || // private
      (a === 198 && (b === 18 || b === 19)) || // benchmarking
      (a === 198 && b === 51) || (a === 203 && b === 0) || // documentation TEST-NET-2/3
      a >= 224 // multicast and reserved
    );
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    // An IPv4-mapped address is judged by the IPv4 it carries.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isNonPublicIp(mapped[1]);
    // The same address in the hex form a URL parser normalises it to: ::ffff:7f00:1 is 127.0.0.1.
    const mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isNonPublicIp(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
    if (lower === '::' || lower === '::1') return true;
    const head = lower.split(':')[0];
    const first = parseInt(head || '0', 16);
    return (
      (first & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (first & 0xfe00) === 0xfc00 || // unique-local fc00::/7
      (first & 0xff00) === 0xff00 || // multicast
      lower.startsWith('2001:db8') || // documentation
      lower.startsWith('64:ff9b') // NAT64 translation of an embedded IPv4
    );
  }
  return true; // not an address at all: refuse
}

export type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultResolver: Resolver = async (hostname) => lookup(hostname, { all: true, verbatim: true });

/**
 * A webhook URL the ingest may call, with the validated address to pin the connection to.
 * Throws with the reason when the URL is not one.
 */
export async function validatedWebhookTarget(
  rawUrl: string,
  resolve: Resolver = defaultResolver,
): Promise<{ url: URL; address: string; family: number }> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('webhook URL is not a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`webhook URL scheme ${url.protocol} is not allowed`);
  }
  if (url.username || url.password) throw new Error('webhook URL must not carry credentials');
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('webhook URL points at a local name');
  }
  const answers = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await resolve(hostname);
  if (!answers.length) throw new Error('webhook hostname did not resolve');
  for (const answer of answers) {
    if (isNonPublicIp(answer.address)) {
      throw new Error('webhook URL resolves to a non-public address');
    }
  }
  return { url, address: answers[0].address, family: answers[0].family };
}

/** The JSON body a webhook receives: the alert, named by the rule's own title when it has one. */
export function webhookPayload(settings: RuleNotifySettings, alert: AlertNotification): Record<string, unknown> {
  return {
    title: settings.webhookTitle?.trim() || alert.ruleName,
    event: alert.type,
    alertId: alert.alertId,
    ruleId: alert.ruleId,
    ruleName: alert.ruleName,
    vehicleId: alert.vehicleId,
    occurredAt: alert.occurredAt.toISOString(),
    message: alert.message,
    lat: alert.lat,
    lon: alert.lon,
    speedKmh: alert.speedKmh,
    data: alert.data ?? null,
  };
}

/**
 * Calls the webhook once. Answers the HTTP status; throws on a refused target or a transport
 * failure. Redirects are not followed: a 3xx is an answer, not an instruction to call somewhere
 * the guard never checked.
 */
export async function sendWebhook(
  settings: RuleNotifySettings,
  alert: AlertNotification,
  resolve: Resolver = defaultResolver,
  timeoutMs = 5_000,
): Promise<number> {
  const { url, address, family } = await validatedWebhookTarget(settings.webhookUrl ?? '', resolve);
  const body = JSON.stringify(webhookPayload(settings, alert));
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<number>((resolvePromise, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': 'AWCIT-GPS/alert-webhook',
        },
        // Pin the connection to the address the guard validated; the Host header and TLS
        // servername still come from the URL, so virtual hosting and certificates work as usual.
        lookup: ((_hostname: string, options: unknown, callback: (...args: unknown[]) => void) => {
          if ((options as { all?: boolean })?.all) callback(null, [{ address, family }]);
          else callback(null, address, family);
        }) as never,
      },
      (res) => {
        res.resume(); // drain without keeping: the body is not ours to store
        res.on('end', () => resolvePromise(res.statusCode ?? 0));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('webhook timed out')));
    req.on('error', reject);
    req.end(body);
  });
}
