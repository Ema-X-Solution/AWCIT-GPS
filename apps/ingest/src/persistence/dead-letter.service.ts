import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';

/**
 * Where refused ingest data goes instead of vanishing.
 *
 * The forward endpoint answers 200 even for records it rejected, deliberately: a 4xx would make
 * Traccar retry a request that will never succeed, and the device has already been acknowledged
 * by the gateway. That decision stands - but "acknowledged and dropped" must not mean "silent".
 * Every rejected record is written here with its reason and a bounded copy of its payload, counted
 * by reason in the metrics, and purged on the raw-packet retention schedule. An operator can then
 * answer "where did that vehicle's positions go" from data, not from a log line that scrolled by.
 *
 * Best effort by design: a dead-letter write that fails is counted and logged, never allowed to
 * turn the deliberate 200 into a retry storm or to block records that were accepted.
 */

export interface DeadLetterEntry {
  /** Which path refused it: `forward`, `forward-parse` or `replay`. */
  source: string;
  identifier?: string | null;
  reason: string;
  payload: unknown;
}

/** One record is a few hundred bytes; anything far larger is stored as a bounded preview. */
export const DEAD_LETTER_MAX_PAYLOAD_BYTES = 16_384;

const SECRET_KEY = /secret|password|passwd|token|auth|credential/i;

/** Deep-copies a payload with secret-looking values removed; the record is evidence, not a vault. */
export function redactPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactPayload(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? '[redacted]' : redactPayload(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Redacted and size-bounded, ready for the jsonb column. */
export function boundPayload(value: unknown): Prisma.InputJsonValue {
  const redacted = redactPayload(value);
  const text = JSON.stringify(redacted) ?? 'null';
  if (Buffer.byteLength(text) <= DEAD_LETTER_MAX_PAYLOAD_BYTES) {
    return JSON.parse(text) as Prisma.InputJsonValue;
  }
  return {
    truncated: true,
    originalBytes: Buffer.byteLength(text),
    preview: text.slice(0, DEAD_LETTER_MAX_PAYLOAD_BYTES),
  };
}

@Injectable()
export class DeadLetters {
  private readonly log = new Logger(DeadLetters.name);
  private readonly byReason = new Map<string, number>();
  private total = 0;
  private writeFailures = 0;

  constructor(private readonly prisma: PrismaService) {}

  /** Records refused entries. Never throws: the ACK decision must not depend on this write. */
  async record(entries: DeadLetterEntry[]): Promise<void> {
    if (entries.length === 0) return;
    for (const entry of entries) {
      this.total += 1;
      this.byReason.set(entry.reason, (this.byReason.get(entry.reason) ?? 0) + 1);
    }
    try {
      await this.prisma.ingestDeadLetter.createMany({
        data: entries.map((entry) => ({
          source: entry.source,
          identifier: entry.identifier ?? null,
          reason: entry.reason,
          payload: boundPayload(entry.payload),
        })),
      });
    } catch (error) {
      this.writeFailures += entries.length;
      this.log.warn(
        `${entries.length} dead-letter record(s) could not be stored (${entries.map((e) => e.reason).join(', ')}): ${(error as Error).message}`,
      );
    }
  }

  metrics(): { total: number; byReason: Record<string, number>; writeFailures: number } {
    return { total: this.total, byReason: Object.fromEntries(this.byReason), writeFailures: this.writeFailures };
  }
}
