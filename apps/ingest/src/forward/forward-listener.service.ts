import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { forwardConfig, ForwardConfig } from './forward.config';
import { ForwardIngest } from './forward-ingest.service';
import { OutboxWorkerService } from '../persistence/outbox-worker.service';
import { ReplayService } from './replay.service';
import { parseForwardBody } from './traccar-payload';
import { CommandReplyWriter } from './command-reply-writer.service';
import { DeadLetters } from '../persistence/dead-letter.service';

/**
 * The endpoint Traccar's forwarder posts decoded positions to.
 *
 * One record per request is what the forwarder sends; the array form is accepted so a batch uploader
 * or an operator can hand over many at once. The reply is 200 whenever the request was understood,
 * including when some records were rejected, because a 4xx would make Traccar retry a request that
 * will never succeed. A database failure answers 503 so Traccar's own retry (and our replay job)
 * pick the records up again. Rejected records are dead-lettered with their reason and payload
 * (DeadLetters) and counted by reason, so the 200 is an accounting decision, not a silent drop.
 */
@Injectable()
export class ForwardListener implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ForwardListener.name);
  private readonly config: ForwardConfig = forwardConfig();
  private server?: Server;

  constructor(
    private readonly ingest: ForwardIngest,
    private readonly replay: ReplayService,
    private readonly replies: CommandReplyWriter,
    // The outbox's health rides on the same endpoint as the forward metrics: a stalled worker has to be
    // visible next to the traffic that keeps feeding it, or the map stops moving with nothing to say why.
    private readonly outbox?: OutboxWorkerService,
    private readonly deadLetters?: DeadLetters,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.maintenance) {
      // A maintenance process must never take a port the running service owns.
      this.log.log('Traccar forward endpoint off: this is a maintenance process');
      return;
    }
    if (!this.config.secret) {
      // No secret means no endpoint: an unauthenticated position writer is not something to open by
      // accident on a server that already accepts devices on port 5027.
      this.log.log('Traccar forward endpoint off: FORWARD_SECRET is not set');
      return;
    }
    const server = createServer((req, res) => {
      this.handle(req, res).catch((err: Error) => {
        this.log.error(`Forward request failed: ${err.message}`);
        this.reply(res, 503, { error: 'unavailable' });
      });
    });
    // One forwarded record per request, so the keep-alive reuse matters: the forwarder posts
    // continuously and opening a socket per position would cost more than the write itself.
    server.keepAliveTimeout = 65_000;
    await new Promise<void>((resolve) => server.listen(this.config.port, this.config.host, resolve));
    this.server = server;
    this.log.log(`Traccar forward listening on HTTP ${this.config.host}:${this.config.port}`);
  }

  /**
   * Stops accepting and ends the connections already open. `close()` alone waits for them, and the
   * forwarder keeps its connection alive between posts, so the socket would outlive the shutdown by
   * up to the keep-alive timeout and keep the process alive with it.
   */
  onApplicationShutdown(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  /** For tests: the port actually bound. */
  boundPort(): number {
    const addr = this.server?.address();
    return typeof addr === 'object' && addr ? addr.port : 0;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url.startsWith('/health')) {
      this.reply(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && url.startsWith('/metrics')) {
      // Behind the same secret as the writes: the totals are not secret, but they say how many
      // vehicles are reporting, which is the client's business and not the internet's.
      if (!this.authorised(req)) {
        this.reply(res, 401, { error: 'unauthorised' });
        return;
      }
      this.reply(res, 200, {
        ...this.ingest.metrics(),
        // Phase B: how many records are waiting for a commit, and how long they waited. Queue lag is a
        // number here rather than something inferred from the drain afterwards.
        queue: this.ingest.queueStats(),
        // Phase A: pending work, the age of the oldest item, and when the last one was processed.
        outbox: this.outbox ? await this.outbox.health() : null,
        deadLetters: this.deadLetters ? this.deadLetters.metrics() : null,
        uptimeSeconds: Math.round(process.uptime()),
      });
      return;
    }
    if (req.method !== 'POST' || (!url.startsWith('/ingest/forward') && !url.startsWith('/ingest/replay'))) {
      this.reply(res, 404, { error: 'not-found' });
      return;
    }
    if (!this.authorised(req)) {
      // Loud on purpose: a wrong secret is a configuration error, and Traccar's retry limit stops
      // the traffic instead of hammering us forever.
      this.log.warn(`Rejected a forward request with a wrong or missing secret from ${req.socket.remoteAddress ?? 'unknown'}`);
      this.reply(res, 401, { error: 'unauthorised' });
      return;
    }

    const body = await this.readBody(req, res);
    if (body === null) return;

    if (url.startsWith('/ingest/replay')) {
      // Operators and the load tests ask for a recovery pass explicitly instead of waiting for the
      // next tick. Same secret: it writes the same rows the live path writes.
      const summary = await this.replay.run();
      this.reply(res, 200, summary);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      this.reply(res, 400, { error: 'invalid-json' });
      return;
    }

    const { records, rejected, replies } = parseForwardBody(parsed);
    if (rejected.length > 0) {
      // Refused before a device could even be named ((0,0), bad coordinates, unknown shape). The
      // reply below still answers 200, so these are dead-lettered and counted by reason here -
      // the payload is in the table, never in the log.
      const byReason = new Map<string, number>();
      for (const r of rejected) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
      this.log.warn(
        `Dead-lettered ${rejected.length} unparseable forwarded record(s): ` +
          [...byReason].map(([reason, n]) => `${reason} x${n}`).join(', '),
      );
      await this.deadLetters?.record(rejected.map((r) => ({
        source: 'forward-parse',
        identifier: r.detail === 'no identifier' ? null : r.detail,
        reason: r.reason,
        payload: r.payload,
      })));
    }
    // The answers a device gave are written first and on their own: a reply that cannot be stored is a
    // lost line, never a lost position, so its failure cannot reach the path below.
    let answered = 0;
    let answeredDuplicate = 0;
    if (replies.length > 0) {
      try {
        const saved = await this.replies.save(replies);
        answered = saved.stored;
        answeredDuplicate = saved.duplicate;
      } catch (error) {
        this.log.warn(`replies were not stored: ${(error as Error).message}`);
      }
    }
    const outcome = await this.ingest.ingest(records);
    this.reply(res, 200, {
      received: outcome.received,
      stored: outcome.stored,
      duplicate: outcome.duplicate,
      rejected: outcome.rejected.reduce((sum, r) => sum + r.records, 0) + rejected.length,
      // Kept apart from `stored`: a reply is not a position, and a caller that adds the two up would
      // read a device's answer as one more fix. `repliesDuplicate` is an answer we already had.
      replies: answered,
      repliesDuplicate: answeredDuplicate,
      // The caller waited for exactly this: the stages behind the number it just got, so a slow
      // forward can be attributed without turning on debug logging on a live server.
      timings: outcome.timings,
    });
  }

  /**
   * Compares digests rather than the strings, so the comparison takes the same time whatever the
   * secret's length and a rejected request cannot be used to guess it character by character.
   */
  private authorised(req: IncomingMessage): boolean {
    const header = req.headers['x-awcit-forward-secret'];
    const given = Array.isArray(header) ? header[0] : header;
    if (typeof given !== 'string' || given === '') return false;
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(this.config.secret).digest();
    return timingSafeEqual(a, b);
  }

  /** Reads the body up to the configured limit; null means the response was already sent. */
  private readBody(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      req.on('data', (chunk: Buffer) => {
        if (done) return;
        size += chunk.length;
        if (size > this.config.maxBodyBytes) {
          done = true;
          this.reply(res, 413, { error: 'too-large' });
          req.destroy();
          resolve(null);
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', () => {
        if (done) return;
        done = true;
        resolve(null);
      });
    });
  }

  private reply(res: ServerResponse, status: number, body: unknown): void {
    if (res.writableEnded) return;
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
    res.end(payload);
  }
}
