import { ElectronEvent } from './electron-payload';
import { ElectronSettings } from './electron.config';

/**
 * The HTTP side of the Electron AVL integration: three calls, one header, and a fixed reading of the
 * codes the provider guide defines (§5).
 *
 * Nothing here decides what to do next - that belongs to the queue - but everything here decides what
 * an answer *means*, and that is the part that has to be one function. A 409 read as a failure would
 * resend a duplicate forever; a 400 read as retryable would send a payload the partner already
 * refused, unchanged, until the 24 hour window closed. So the meaning is a pure function of the status
 * code (`classifyElectronStatus`), the retry rule is a pure function of the meaning
 * (`isRetryableClass`), and both are tested against every code in the guide.
 *
 * The key never leaves this file: it is put in the header of a request and nowhere else. Errors carry
 * the status, the partner's own error text and the request id they ask to be quoted, never the header
 * and never the request body.
 */

/** What a status code means for us, in the guide's own vocabulary. */
export type ElectronStatusClass =
  | 'accepted' // 202: received and queued
  | 'partial' // 207: per-event results in the body
  | 'invalid' // 400: the payload failed validation; do not retry unchanged
  | 'unauthorized' // 401: the key is missing, unknown or revoked; do not retry unchanged
  | 'duplicate' // 409: already received; safe to ignore
  | 'throttled' // 429: too many failed attempts; fix the credentials and wait
  | 'unavailable' // 503, and any other 5xx: the service failed, not the request
  | 'unexpected'; // anything else: a misconfiguration, which must not loop

export function classifyElectronStatus(status: number): ElectronStatusClass {
  if (status === 202) return 'accepted';
  if (status === 207) return 'partial';
  if (status === 400) return 'invalid';
  if (status === 401) return 'unauthorized';
  if (status === 409) return 'duplicate';
  if (status === 429) return 'throttled';
  if (status === 503) return 'unavailable';
  // A 500, 502 or 504 is the service failing to answer, which is what 503 means; the guide names 503
  // because that is what its gateway returns, not because a different 5xx means "your fault".
  if (status >= 500 && status < 600) return 'unavailable';
  return 'unexpected';
}

/**
 * Whether the same request, unchanged, may be sent again later.
 *
 * Only the two the guide names - 429 and 503 - plus the transport failing to produce an answer at all.
 * 400 and 401 are refused here by name rather than by omission: they are the two a naive retry loop
 * turns into a permanent flood of identical rejected payloads.
 */
export function isRetryableClass(cls: ElectronStatusClass): boolean {
  return cls === 'throttled' || cls === 'unavailable';
}

/** One event's fate, as far as the client can tell. */
export type ElectronSendOutcome =
  | { kind: 'accepted'; httpStatus: number; eventId?: string }
  | { kind: 'duplicate'; httpStatus: number }
  | { kind: 'rejected'; httpStatus: number; error?: string }
  | { kind: 'unauthorized'; httpStatus: number; error?: string }
  | { kind: 'retry'; httpStatus: number | null; error?: string; retryAfterMs?: number };

export interface ElectronBatchOutcome {
  /** One outcome per event, in the order the events were handed over. */
  outcomes: ElectronSendOutcome[];
  httpStatus: number | null;
  retryAfterMs?: number;
}

export interface ElectronPingResult {
  ok: boolean;
  httpStatus: number | null;
  providerId?: string;
  serverTime?: string;
  error?: string;
}

/** The guide's batch ceiling. A caller that hands over more is a bug, not a reason to split silently. */
export const ELECTRON_BATCH_LIMIT = 1000;

export class ElectronConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ElectronConfigError';
  }
}

const causeCodeOf = (err: unknown): string | null => {
  const cause = (err as { cause?: { code?: unknown } }).cause;
  return typeof cause?.code === 'string' ? cause.code : null;
};

/** `Retry-After` is either a number of seconds or an HTTP date; both are read, anything else ignored. */
export function retryAfterMs(value: string | null, now: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** The partner's own message for a refusal, bounded: the body is theirs, the log line is ours. */
const errorText = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null) return undefined;
  const record = body as { error?: unknown; message?: unknown; request_id?: unknown };
  const parts: string[] = [];
  if (typeof record.error === 'string') parts.push(record.error);
  if (typeof record.message === 'string') parts.push(record.message);
  // The guide asks for the request id when contacting support, so it travels with the error.
  if (typeof record.request_id === 'string') parts.push(`request_id ${record.request_id}`);
  return parts.length > 0 ? parts.join(': ').slice(0, 500) : undefined;
};

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

export class ElectronClient {
  constructor(private readonly settings: ElectronSettings) {}

  /**
   * The guide's own go-live check: `GET /v1/telemetry/ping`, which answers with the provider id and
   * the server's time. It is the one call that proves the key and the network without sending
   * anything about a vehicle.
   */
  async ping(): Promise<ElectronPingResult> {
    const refusal = this.refusal();
    if (refusal) return { ok: false, httpStatus: null, error: refusal };
    const res = await this.request(`${this.settings.baseUrl}/v1/telemetry/ping`, { method: 'GET' });
    if ('error' in res) return { ok: false, httpStatus: null, error: res.error };
    const body = parseJson(res.text);
    if (res.status !== 200) {
      return { ok: false, httpStatus: res.status, error: errorText(body) ?? `HTTP ${res.status}` };
    }
    const record = (body ?? {}) as { provider_id?: unknown; server_time?: unknown };
    return {
      ok: true,
      httpStatus: res.status,
      providerId: typeof record.provider_id === 'string' ? record.provider_id : undefined,
      serverTime: typeof record.server_time === 'string' ? record.server_time : undefined,
    };
  }

  /** One event, `POST /v1/telemetry`. */
  async send(event: ElectronEvent): Promise<ElectronSendOutcome> {
    const refusal = this.refusal();
    if (refusal) return { kind: 'retry', httpStatus: null, error: refusal };
    const res = await this.request(`${this.settings.baseUrl}/v1/telemetry`, {
      method: 'POST',
      body: JSON.stringify(event),
    });
    if ('error' in res) return { kind: 'retry', httpStatus: null, error: res.error };
    return this.outcomeFor(res.status, parseJson(res.text), retryAfterMs(res.retryAfter));
  }

  /**
   * Up to 1,000 events, `POST /v1/telemetry/batch`, with the per-event results a 207 carries.
   *
   * A 202 answers for the whole batch; a 207 answers event by event, and an index the partner did not
   * mention is retried rather than assumed accepted - resending is safe (a duplicate is a 409), and
   * assuming success would drop a position silently.
   */
  async sendBatch(events: ElectronEvent[]): Promise<ElectronBatchOutcome> {
    if (events.length === 0) return { outcomes: [], httpStatus: null };
    if (events.length > ELECTRON_BATCH_LIMIT) {
      throw new RangeError(`a batch may carry at most ${ELECTRON_BATCH_LIMIT} events, got ${events.length}`);
    }
    const refusal = this.refusal();
    if (refusal) {
      return { outcomes: events.map(() => ({ kind: 'retry' as const, httpStatus: null, error: refusal })), httpStatus: null };
    }
    const res = await this.request(`${this.settings.baseUrl}/v1/telemetry/batch`, {
      method: 'POST',
      body: JSON.stringify({ events }),
    });
    if ('error' in res) {
      return {
        outcomes: events.map(() => ({ kind: 'retry' as const, httpStatus: null, error: res.error })),
        httpStatus: null,
      };
    }
    const wait = retryAfterMs(res.retryAfter);
    const body = parseJson(res.text);
    if (res.status !== 207) {
      const outcome = this.outcomeFor(res.status, body, wait);
      return { outcomes: events.map(() => outcome), httpStatus: res.status, ...(wait === undefined ? {} : { retryAfterMs: wait }) };
    }
    const results = (body as { results?: unknown } | null)?.results;
    const perEvent = new Map<number, ElectronSendOutcome>();
    if (Array.isArray(results)) {
      for (const entry of results) {
        const row = entry as { index?: unknown; status?: unknown; error?: unknown; event_id?: unknown };
        const index = typeof row.index === 'number' ? row.index : NaN;
        if (!Number.isInteger(index) || index < 0 || index >= events.length) continue;
        perEvent.set(index, this.outcomeForEntry(row, wait));
      }
    }
    return {
      outcomes: events.map((_, index) =>
        perEvent.get(index) ?? { kind: 'retry', httpStatus: 207, error: 'the partner did not report this event' },
      ),
      httpStatus: 207,
      ...(wait === undefined ? {} : { retryAfterMs: wait }),
    };
  }

  /** A 207 entry: the guide says `status` per event, and a code is what its own examples carry. */
  private outcomeForEntry(
    row: { status?: unknown; error?: unknown; event_id?: unknown },
    wait: number | undefined,
  ): ElectronSendOutcome {
    const text = typeof row.error === 'string' ? row.error : undefined;
    const eventId = typeof row.event_id === 'string' ? row.event_id : undefined;
    if (typeof row.status === 'number') {
      return this.outcomeFor(row.status, { error: text, event_id: eventId }, wait);
    }
    const word = typeof row.status === 'string' ? row.status.toLowerCase() : '';
    if (word === 'accepted' || word === 'queued' || word === 'ok') {
      return { kind: 'accepted', httpStatus: 202, ...(eventId ? { eventId } : {}) };
    }
    if (word === 'duplicate' || word === 'exists') return { kind: 'duplicate', httpStatus: 409 };
    if (word === 'rejected' || word === 'invalid' || word === 'error' || word === 'failed') {
      return { kind: 'rejected', httpStatus: 400, ...(text ? { error: text } : {}) };
    }
    // An entry we cannot read is not a success and not a refusal: retrying it is safe, dropping it is not.
    return { kind: 'retry', httpStatus: 207, error: 'unclassified batch result' };
  }

  private outcomeFor(status: number, body: unknown, wait: number | undefined): ElectronSendOutcome {
    const cls = classifyElectronStatus(status);
    const error = errorText(body);
    switch (cls) {
      case 'accepted': {
        const record = (body ?? {}) as { event_id?: unknown };
        const eventId = typeof record.event_id === 'string' ? record.event_id : undefined;
        return { kind: 'accepted', httpStatus: status, ...(eventId ? { eventId } : {}) };
      }
      case 'duplicate':
        return { kind: 'duplicate', httpStatus: status };
      case 'unauthorized':
        return { kind: 'unauthorized', httpStatus: status, ...(error ? { error } : {}) };
      case 'invalid':
        return { kind: 'rejected', httpStatus: status, ...(error ? { error } : {}) };
      case 'throttled':
      case 'unavailable':
        return { kind: 'retry', httpStatus: status, ...(error ? { error } : {}), ...(wait === undefined ? {} : { retryAfterMs: wait }) };
      default:
        // A 403, a 404 or a redirect: the address or the account is wrong, and no amount of retrying
        // changes that. It is recorded as a failure so it is visible instead of looping quietly.
        return { kind: 'rejected', httpStatus: status, error: error ?? `unexpected HTTP ${status}` };
    }
  }

  /**
   * Why this client cannot be used at all, or null.
   *
   * HTTPS is enforced because the guide says so and because the alternative is an API key travelling
   * in clear text. A local address is exempt: that is how the tests drive the real client against a
   * real server, and it cannot reach the partner's host.
   */
  private refusal(): string | null {
    if (!this.settings.apiKey) return 'ELECTRON_API_KEY is not set';
    let url: URL;
    try {
      url = new URL(this.settings.baseUrl);
    } catch {
      return 'ELECTRON_BASE_URL is not a URL';
    }
    const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) return 'ELECTRON_BASE_URL must be https';
    return null;
  }

  /** The one place a request leaves this class, so a transport failure is reported as one. */
  private async request(
    url: string,
    init: { method: 'GET' | 'POST'; body?: string },
  ): Promise<{ status: number; text: string; retryAfter: string | null } | { error: string }> {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: init.method,
        headers: {
          accept: 'application/json',
          'x-electron-api-key': this.settings.apiKey,
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: AbortSignal.timeout(this.settings.timeoutMs),
      });
      const text = await res.text().catch(() => '');
      return { status: res.status, text, retryAfter: res.headers.get('retry-after') };
    } catch (err) {
      // No request body, no header and no key: only what the network did and how long it waited.
      const cause = causeCodeOf(err);
      const detail = err instanceof Error ? err.message : String(err);
      return { error: `no answer after ${Date.now() - started} ms (${cause ?? 'no cause code'}: ${detail})` };
    }
  }
}
