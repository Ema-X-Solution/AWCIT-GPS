import { Injectable, Logger } from '@nestjs/common';
import { ForwardConfig } from './forward.config';
import { TraccarDeviceJson, TraccarPositionJson } from './traccar-payload';

/**
 * Why Traccar refused a call.
 *
 * The response body is never kept: Traccar answers with a Java stack trace, and a stack trace can
 * carry the SQL that produced it. Only the class is reported, so a log line says what went wrong
 * without carrying anything that belongs to another system.
 */
export type TraccarFailure = 'auth' | 'permission' | 'device-limit' | 'invalid' | 'unknown';

export class TraccarRequestError extends Error {
  constructor(
    readonly reason: TraccarFailure,
    readonly status: number,
    readonly call: string,
  ) {
    super(`Traccar ${call} failed: ${reason} (HTTP ${status})`);
    this.name = 'TraccarRequestError';
  }
}

/**
 * A call that never got an answer: DNS, connection, TLS, or the deadline running out.
 *
 * `fetch` throws a bare `TypeError: fetch failed` and hides the reason one level down in `cause`,
 * which is where undici keeps `code` (ENOTFOUND, ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT, ...). A link
 * that fails with only "fetch failed" says nothing about what to fix, so this error carries the cause
 * code, the cause message and how long the call waited. It carries no request or response body: the
 * device's own payload never belongs in a log line about a network fault.
 */
export class TraccarTransportError extends Error {
  constructor(
    readonly call: string,
    readonly elapsedMs: number,
    readonly causeCode: string | null,
    cause: unknown,
  ) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(
      `Traccar ${call} got no answer after ${elapsedMs} ms ` +
        `(${causeCode ?? 'no cause code'}: ${detail})`,
    );
    this.name = 'TraccarTransportError';
  }
}

/** The code undici puts on the reason a connection failed, when it puts one there at all. */
const causeCodeOf = (err: unknown): string | null => {
  const cause = (err as { cause?: { code?: unknown } }).cause;
  return typeof cause?.code === 'string' ? cause.code : null;
};

/** The one constraint whose violation means "this device is already in Traccar". */
const UNIQUE_IDENTIFIER_CONSTRAINT = 'tc_devices_uniqueid_key';

/**
 * Whether a failed answer says the identifier is already taken.
 *
 * This is the one 400 that is not an error: Traccar keeps a unique constraint on `tc_devices.uniqueid`,
 * and the create that hits it created nothing because the device is already there. It is matched on
 * that exact constraint name, not on the status and not on the word "uniqueid": the same table has
 * other unique constraints, and a violation of one of those is a real failure, not a device that
 * already exists.
 */
export function isDuplicateIdentifier(status: number, body: string): boolean {
  if (status !== 400) return false;
  // Postgres words it `duplicate key value violates unique constraint "tc_devices_uniqueid_key"`.
  // The name is matched with its quotes so a constraint that merely contains it cannot match.
  return new RegExp(`duplicate key value violates unique constraint "${UNIQUE_IDENTIFIER_CONSTRAINT}"`, 'i').test(body);
}

/**
 * What a failed Traccar answer means.
 *
 * Traccar answers 400 for a validation error, for an administrator-only call, for a write the account
 * is not allowed to make, and for a token it cannot verify; 401 only arrives when no usable token was
 * sent at all. Anything not recognised here is `unknown`, and every failure that is not a confirmed
 * duplicate is treated as a failure by the caller - guessing that an unexplained 400 meant "already
 * there" is what made a permission problem look like a device that Traccar secretly held.
 */
export function classifyTraccarFailure(status: number, body: string): TraccarFailure {
  if (status === 401) return 'auth';
  if (status === 403) return 'permission';
  const text = body.toLowerCase();
  if (text.includes('administrator access required')) return 'permission';
  if (text.includes('operation restricted')) return 'permission';
  if (text.includes('write access denied')) return 'permission';
  if (text.includes('cryptomanager') || text.includes('signature') || text.includes('unauthorized')) return 'auth';
  if (text.includes('invalid device identifier')) return 'invalid';
  return 'unknown';
}

/**
 * The only part of Traccar we talk to: its HTTP API, with the ingest account's token. Kept behind this
 * class so swapping Traccar for another decoder later means rewriting this file, not the ingest path.
 */
@Injectable()
export class TraccarClient {
  /**
   * The API answers a window whole: it ignores `limit` and `after`. A caller that paged it would ask
   * for the same rows again on every page, so the flag says so and the replay reads the window once.
   */
  readonly paginates = false;

  private readonly log = new Logger(TraccarClient.name);

  constructor(private readonly config: ForwardConfig) {}

  /**
   * Positions Traccar stored for one device between two instants.
   *
   * The device id is required: without it Traccar answers with an empty list, which is how a replay
   * silently recovers nothing. Verified against 6.18.1 - `/api/positions?from&to` returns `[]` and
   * `/api/positions?deviceId=..&from&to` returns the whole window.
   *
   * A device this account may not read is an error, never an empty list: a refusal that looked like
   * "no positions" would be counted as a completed recovery of nothing.
   */
  async positions(
    deviceId: number,
    from: Date,
    to: Date,
    // Paging belongs to the table reader; the API answers a window whole. Kept in the signature so
    // both readers share one interface, and ignored on purpose rather than silently truncated.
    _options?: { limit?: number; after?: { serverTime: Date; id: number } },
  ): Promise<TraccarPositionJson[]> {
    const query = new URLSearchParams({
      deviceId: String(deviceId),
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const body = await this.get(`/api/positions?${query.toString()}`);
    if (!Array.isArray(body)) throw new Error('Traccar returned a position list that is not an array');
    return body as TraccarPositionJson[];
  }

  /**
   * Registers a device in Traccar and returns its id, or null when Traccar already knows that IMEI.
   *
   * This is what makes a device recoverable before it ever reports: the id exists as soon as it is
   * registered in AWCIT GPS, so a replay can ask Traccar for its positions even if the device's first
   * position arrived while our API was down.
   *
   * `null` means one thing only: the create hit the unique identifier constraint, so no second device
   * was created. Every other failure throws a `TraccarRequestError` carrying the class of the failure,
   * because an unexplained 400 must not be read as "already there".
   */
  async createDevice(uniqueId: string, name: string): Promise<number | null> {
    // The group is part of the create, not a second call: a device that exists without it is one the
    // commands account cannot reach, and a follow-up update that never runs leaves it that way.
    const groupId = this.config.traccarDeviceGroupId;
    const res = await this.request(`${this.config.replay.url}/api/devices`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.replay.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ name, uniqueId, ...(groupId > 0 ? { groupId } : {}) }),
      signal: AbortSignal.timeout(30_000),
    }, 'create device');
    if (res.ok) {
      const body = (await res.json()) as { id?: number };
      if (typeof body.id === 'number') return body.id;
      throw new TraccarRequestError('invalid', res.status, 'create device');
    }
    const text = await res.text().catch(() => '');
    if (isDuplicateIdentifier(res.status, text)) return null;
    throw new TraccarRequestError(await this.reasonFor(res.status, text), res.status, 'create device');
  }

  /** Traccar's device id to IMEI. Our own keys never use the Traccar id: it changes on a reinstall. */
  async devices(): Promise<Map<number, string>> {
    // `?all=true` is not an optimisation: Traccar binds the account filter as an INTEGER, and the
    // service account's id does not fit, so the plain call answers 400 for this token.
    const body = await this.get('/api/devices?all=true');
    const map = new Map<number, string>();
    if (!Array.isArray(body)) return map;
    for (const device of body as TraccarDeviceJson[]) {
      if (typeof device.id === 'number' && typeof device.uniqueId === 'string') map.set(device.id, device.uniqueId);
    }
    return map;
  }

  /**
   * Traccar reports "the account may not write" and "the account has used up its device allowance"
   * with the same message. When the allowance is configured we can tell them apart by counting the
   * devices this account can see, which is what makes a full account look different from a broken one.
   */
  private async reasonFor(status: number, body: string): Promise<TraccarFailure> {
    const reason = classifyTraccarFailure(status, body);
    if (reason !== 'permission' || this.config.traccarDeviceLimit <= 0) return reason;
    if (!body.toLowerCase().includes('write access denied')) return reason;
    try {
      const devices = await this.devices();
      return devices.size >= this.config.traccarDeviceLimit ? 'device-limit' : reason;
    } catch {
      return reason;
    }
  }

  /**
   * The one place a call to Traccar leaves this class.
   *
   * It exists so a transport failure is reported as one: how long the call waited and why the
   * connection did not answer, rather than undici's bare "fetch failed". Nothing about the request
   * or the device is added to the message - only the call's name.
   */
  private async request(url: string, init: RequestInit, call: string): Promise<Response> {
    const started = Date.now();
    try {
      return await fetch(url, init);
    } catch (err) {
      throw new TraccarTransportError(call, Date.now() - started, causeCodeOf(err), err);
    }
  }

  private async get(path: string): Promise<unknown> {
    const url = `${this.config.replay.url}${path}`;
    const res = await this.request(url, {
      headers: { authorization: `Bearer ${this.config.replay.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(120_000),
    }, path.split('?')[0]);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // The token is never logged; the path without its query is enough to find the call.
      throw new TraccarRequestError(classifyTraccarFailure(res.status, text), res.status, path.split('?')[0]);
    }
    return res.json();
  }
}
