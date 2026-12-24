import { AddressInfo } from 'node:net';
import { IncomingMessage, Server, ServerResponse, createServer } from 'node:http';
import {
  ElectronClient,
  classifyElectronStatus,
  isRetryableClass,
  retryAfterMs,
} from '../src/electron/electron-client';
import { ElectronSettings } from '../src/electron/electron.config';
import { ElectronEvent } from '../src/electron/electron-payload';

/**
 * The client against a real HTTP server, one answer per case.
 *
 * A fake `fetch` would prove the code calls what it calls; a real server on a loopback port also
 * proves the header is on the wire, the body is the JSON the guide describes, and a `Retry-After` is
 * read from a real response. The server is the guide's own table of codes (§5), one case each, and the
 * two behaviours that matter are asserted for every one of them: what it means, and whether it is
 * retried.
 */

const event: ElectronEvent = {
  device_id: '359892000000099',
  mobile_id: '359892000000099',
  unit_id: 'SIM-U1',
  event_code: 2,
  event_time: 1714380000,
  lat: 24.7136,
  lon: 46.6753,
  speed: 80,
};

interface Captured {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let server: Server;
let baseUrl: string;
let reply: (req: IncomingMessage, res: ServerResponse, body: string) => void;
let captured: Captured[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      captured.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      reply(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  captured = [];
});

const settings = (overrides: Partial<ElectronSettings> = {}): ElectronSettings => ({
  baseUrl,
  apiKey: 'test-key',
  batchMax: 1000,
  timeoutMs: 2000,
  lockSeconds: 120,
  dryRun: false,
  ...overrides,
});

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  reply = (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
};

describe('what each status code means', () => {
  it('reads every code the guide defines', () => {
    expect(classifyElectronStatus(202)).toBe('accepted');
    expect(classifyElectronStatus(207)).toBe('partial');
    expect(classifyElectronStatus(400)).toBe('invalid');
    expect(classifyElectronStatus(401)).toBe('unauthorized');
    expect(classifyElectronStatus(409)).toBe('duplicate');
    expect(classifyElectronStatus(429)).toBe('throttled');
    expect(classifyElectronStatus(503)).toBe('unavailable');
  });

  it('retries the two the guide names, and nothing else', () => {
    expect(isRetryableClass('throttled')).toBe(true);
    expect(isRetryableClass('unavailable')).toBe(true);
    for (const cls of ['accepted', 'partial', 'invalid', 'unauthorized', 'duplicate', 'unexpected'] as const) {
      expect(isRetryableClass(cls)).toBe(false);
    }
  });

  it('treats any other server failure as unavailable, and a client error as a misconfiguration', () => {
    expect(classifyElectronStatus(500)).toBe('unavailable');
    expect(classifyElectronStatus(504)).toBe('unavailable');
    expect(classifyElectronStatus(403)).toBe('unexpected');
    expect(classifyElectronStatus(404)).toBe('unexpected');
  });
});

describe('a single event', () => {
  it('sends the key in the header the guide names, with a JSON body', async () => {
    answer(202, { status: 'accepted', event_id: 'evt-9', received_at: '2026-12-22T00:00:00Z' });
    const result = await new ElectronClient(settings()).send(event);

    expect(result).toEqual({ kind: 'accepted', httpStatus: 202, eventId: 'evt-9' });
    expect(captured[0].method).toBe('POST');
    expect(captured[0].url).toBe('/v1/telemetry');
    expect(captured[0].headers['x-electron-api-key']).toBe('test-key');
    expect(captured[0].headers['content-type']).toBe('application/json');
    expect(JSON.parse(captured[0].body)).toEqual(event);
  });

  it('reports a 400 with the partner’s own words and the request id they ask to be quoted', async () => {
    answer(400, {
      error: 'BAD_REQUEST',
      message: 'Payload failed validation',
      request_id: 'req-77',
      validation_errors: [{ path: 'lat', code: 'out_of_range', message: 'lat must be between -90 and 90' }],
    });
    const result = await new ElectronClient(settings()).send(event);

    expect(result.kind).toBe('rejected');
    expect(result).toMatchObject({ httpStatus: 400 });
    expect((result as { error?: string }).error).toContain('BAD_REQUEST');
    expect((result as { error?: string }).error).toContain('req-77');
  });

  it('reports a 401 as unauthorized, which is not retried', async () => {
    answer(401, { error: 'UNAUTHORIZED', message: 'unknown key' });
    const result = await new ElectronClient(settings()).send(event);
    expect(result).toMatchObject({ kind: 'unauthorized', httpStatus: 401 });
  });

  it('reports a 409 as a duplicate, which is a success', async () => {
    answer(409, { error: 'DUPLICATE' });
    const result = await new ElectronClient(settings()).send(event);
    expect(result).toMatchObject({ kind: 'duplicate', httpStatus: 409 });
  });

  it('reads Retry-After on a 429', async () => {
    answer(429, { error: 'TOO_MANY_ATTEMPTS' }, { 'retry-after': '5' });
    const result = await new ElectronClient(settings()).send(event);
    expect(result).toMatchObject({ kind: 'retry', httpStatus: 429, retryAfterMs: 5000 });
  });

  it('treats a 503 as a retry, with no Retry-After needed', async () => {
    answer(503, { error: 'UNAVAILABLE' });
    const result = await new ElectronClient(settings()).send(event);
    expect(result).toMatchObject({ kind: 'retry', httpStatus: 503 });
    expect((result as { retryAfterMs?: number }).retryAfterMs).toBeUndefined();
  });

  it('does not retry a 403: the address or the account is wrong, and retrying will not change it', async () => {
    answer(403, { error: 'FORBIDDEN' });
    const result = await new ElectronClient(settings()).send(event);
    expect(result.kind).toBe('rejected');
  });

  it('turns a connection that never answers into a retry, and says how long it waited', async () => {
    // A port nothing listens on: the failure the guide calls a network error.
    const dead = await new ElectronClient(settings({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 500 })).send(event);
    expect(dead.kind).toBe('retry');
    expect(dead.httpStatus).toBeNull();
    expect((dead as { error?: string }).error).toMatch(/no answer after \d+ ms/);
  });
});

describe('a batch', () => {
  it('sends the events under the key the guide names, and reads a 202 for the whole batch', async () => {
    answer(202, { status: 'accepted', received: 2 });
    const result = await new ElectronClient(settings()).sendBatch([event, { ...event, event_time: event.event_time + 30 }]);

    expect(result.httpStatus).toBe(202);
    expect(result.outcomes.map((o) => o.kind)).toEqual(['accepted', 'accepted']);
    expect(captured[0].url).toBe('/v1/telemetry/batch');
    const body = JSON.parse(captured[0].body) as { events: ElectronEvent[] };
    expect(body.events).toHaveLength(2);
  });

  it('reads a 207 event by event, and retries an index the partner did not report', async () => {
    answer(207, {
      results: [
        { index: 0, status: 202, event_id: 'evt-0' },
        { index: 1, status: 409 },
        { index: 2, status: 400, error: 'event_time is in the future' },
      ],
    });
    const events = [0, 1, 2, 3].map((i) => ({ ...event, event_time: event.event_time + i * 30 }));
    const result = await new ElectronClient(settings()).sendBatch(events);

    expect(result.outcomes[0]).toMatchObject({ kind: 'accepted', eventId: 'evt-0' });
    expect(result.outcomes[1]).toMatchObject({ kind: 'duplicate' });
    expect(result.outcomes[2]).toMatchObject({ kind: 'rejected' });
    expect(result.outcomes[3]).toMatchObject({ kind: 'retry' });
    // The partner's own words reach the queue row, so the operator can read why.
    expect((result.outcomes[2] as { error?: string }).error).toContain('in the future');
  });

  it('reads a 207 whose statuses are words', async () => {
    answer(207, { results: [{ index: 0, status: 'accepted' }, { index: 1, status: 'duplicate' }] });
    const result = await new ElectronClient(settings()).sendBatch([event, event]);
    expect(result.outcomes.map((o) => o.kind)).toEqual(['accepted', 'duplicate']);
  });

  it('answers every event with the batch’s own refusal when the whole batch fails', async () => {
    answer(401, { error: 'UNAUTHORIZED' });
    const result = await new ElectronClient(settings()).sendBatch([event, event, event]);
    expect(result.outcomes.map((o) => o.kind)).toEqual(['unauthorized', 'unauthorized', 'unauthorized']);
  });

  it('refuses more than the guide’s thousand in one call', async () => {
    const events = Array.from({ length: 1001 }, () => event);
    await expect(new ElectronClient(settings()).sendBatch(events)).rejects.toBeInstanceOf(RangeError);
  });
});

describe('the ping', () => {
  it('proves the key without sending anything about a vehicle', async () => {
    answer(200, { provider_id: 'PB-AVL', server_time: '2026-12-22T00:00:00Z' });
    const result = await new ElectronClient(settings()).ping();

    expect(result).toMatchObject({ ok: true, httpStatus: 200, providerId: 'PB-AVL', serverTime: '2026-12-22T00:00:00Z' });
    expect(captured[0].method).toBe('GET');
    expect(captured[0].url).toBe('/v1/telemetry/ping');
    expect(captured[0].headers['x-electron-api-key']).toBe('test-key');
    expect(captured[0].body).toBe('');
  });

  it('reports a bad key as a failure, not as a retry', async () => {
    answer(401, { error: 'UNAUTHORIZED' });
    const result = await new ElectronClient(settings()).ping();
    expect(result.ok).toBe(false);
    expect(result.httpStatus).toBe(401);
  });
});

describe('what the client refuses to do at all', () => {
  it('will not send without a key', async () => {
    const result = await new ElectronClient(settings({ apiKey: '' })).send(event);
    expect(result).toMatchObject({ kind: 'retry', httpStatus: null });
    expect((result as { error?: string }).error).toContain('ELECTRON_API_KEY');
    expect(captured).toHaveLength(0);
  });

  it('will not send a key over plain HTTP to a remote host', async () => {
    const result = await new ElectronClient(settings({ baseUrl: 'http://electronapi.spb.com.sa/avl' })).send(event);
    expect(result.kind).toBe('retry');
    expect((result as { error?: string }).error).toContain('https');
    expect(captured).toHaveLength(0);
  });
});

describe('Retry-After', () => {
  it('reads seconds, an HTTP date, and nothing else', () => {
    expect(retryAfterMs('7')).toBe(7000);
    expect(retryAfterMs('0')).toBe(0);
    const at = new Date('2026-12-22T00:00:30Z');
    expect(retryAfterMs(at.toUTCString(), Date.parse('2026-12-22T00:00:00Z'))).toBe(30_000);
    expect(retryAfterMs('soon')).toBeUndefined();
    expect(retryAfterMs(null)).toBeUndefined();
  });
});
