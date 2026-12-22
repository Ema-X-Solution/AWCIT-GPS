import { Injectable, Logger } from '@nestjs/common';
import { apiConfig } from '../config/api.config';

/** What Traccar answered to a command POST. */
export interface TraccarAnswer {
  httpStatus: number;
  body: unknown;
}

/**
 * The one call this feature makes to the gateway.
 *
 * Kept in its own file for the reason the ingest's client is: the payload shape, the token and the
 * timeout are one concern, and a caller that only wants to send a command should not have to know how
 * Traccar is addressed. The token is never logged, and a failure carries the HTTP status and the class
 * of the refusal, never Traccar's response body - that body is a Java stack trace, and a stack trace can
 * carry the SQL behind it.
 */
@Injectable()
export class TraccarCommandClient {
  private readonly log = new Logger(TraccarCommandClient.name);

  /** Whether this deployment can send at all: both the address and the token are configured. */
  get configured(): boolean {
    return Boolean(apiConfig.traccarUrl && apiConfig.traccarToken);
  }

  async send(body: Record<string, unknown>, timeoutMs = 5000): Promise<TraccarAnswer> {
    const base = apiConfig.traccarUrl.replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/api/commands/send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiConfig.traccarToken}`,
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      // 200 and 202 both carry a body worth reading; an error's body is not read at all.
      const text = res.ok ? await res.text() : '';
      let parsed: unknown = null;
      if (text) {
        try { parsed = JSON.parse(text); } catch { parsed = null; }
      }
      if (!res.ok) this.log.warn(`Traccar refused a command: HTTP ${res.status}`);
      return { httpStatus: res.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The queued commands Traccar says it has sent, for the log's «وصل» state.
   *
   * Traccar writes a `queuedCommandSent` event carrying the queue row's id when a waiting command goes
   * out on the device's next connection. Reading them is best effort: an unreachable gateway leaves the
   * log exactly as it was, and a command stays «في انتظار الاتصال» until Traccar confirms it.
   */
  async sentQueuedEvents(from: Date, to: Date, timeoutMs = 4000): Promise<Set<number>> {
    const base = apiConfig.traccarUrl.replace(/\/$/, '');
    const query = new URLSearchParams({
      type: 'queuedCommandSent',
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/api/reports/events?${query.toString()}`, {
        headers: { Authorization: `Bearer ${apiConfig.traccarToken}`, accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return new Set();
      const rows = (await res.json()) as { attributes?: { id?: unknown } }[];
      const ids = new Set<number>();
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = row?.attributes?.id;
        if (typeof id === 'number' && Number.isFinite(id)) ids.add(id);
      }
      return ids;
    } catch {
      return new Set();
    } finally {
      clearTimeout(timer);
    }
  }
}
