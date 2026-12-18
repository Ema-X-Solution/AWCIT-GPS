import { Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';
import { OutboxEvent, OutboxKind, OutboxStore } from './outbox';

/**
 * The outbox as PostgreSQL holds it.
 *
 * The claim is the part that has to be right: `FOR UPDATE SKIP LOCKED` means two workers never take the
 * same row, and the `locked_until` stamp is what returns a row to the queue if the worker holding it
 * dies before it finishes. Ordering is per device, by the time the work was written, so a device's
 * state updates cannot overtake each other.
 *
 * `attempts` is incremented at claim time, not at failure: a worker that dies mid-handling has already
 * used that attempt, which is what keeps a poison event from being retried forever at full speed.
 */
@Injectable()
export class PrismaOutboxStore implements OutboxStore {
  /** How long a claim holds a row before another worker may take it. */
  private static readonly LOCK_SECONDS = 60;

  constructor(private readonly prisma: PrismaService) {}

  async claim(limit: number): Promise<OutboxEvent[]> {
    const rows = await this.prisma.$queryRaw<Array<{
      id: string;
      device_id: string;
      vehicle_id: string | null;
      kind: string;
      payload: unknown;
      attempts: number;
      available_at: Date;
    }>>`
      WITH due AS (
        SELECT e.id
          FROM outbox_events e
         WHERE e.processed_at IS NULL
           AND e.available_at <= now()
           AND (e.locked_until IS NULL OR e.locked_until < now())
           -- One worker per device at a time: a row is skipped while another worker holds a row of
           -- the same device, so two workers can never handle one device's work out of order.
           AND NOT EXISTS (
             SELECT 1 FROM outbox_events held
              WHERE held.device_id = e.device_id
                AND held.locked_until > now()
                AND held.id <> e.id
           )
           -- And nothing overtakes an earlier event of the same device: while an older unprocessed row
           -- exists - including one waiting to be retried after a failure - only that row is a
           -- candidate. Ordering per device is the whole point; a retry that let later work through
           -- would apply a position's effects before the one before it.
           AND NOT EXISTS (
             SELECT 1 FROM outbox_events earlier
              WHERE earlier.device_id = e.device_id
                AND earlier.processed_at IS NULL
                AND (earlier.created_at, earlier.id) < (e.created_at, e.id)
           )
         ORDER BY e.device_id, e.created_at, e.id
         LIMIT ${limit}
         FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_events e
         SET locked_until = now() + make_interval(secs => ${PrismaOutboxStore.LOCK_SECONDS}),
             attempts = e.attempts + 1
        FROM due
       WHERE e.id = due.id
      RETURNING e.id, e.device_id, e.vehicle_id, e.kind, e.payload, e.attempts, e.available_at`;
    return rows.map((row) => ({
      id: row.id,
      deviceId: row.device_id,
      vehicleId: row.vehicle_id,
      kind: row.kind as OutboxKind,
      payload: row.payload,
      attempts: row.attempts,
      availableAt: row.available_at,
    }));
  }

  async complete(id: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE outbox_events SET processed_at = now(), locked_until = NULL, last_error = NULL
       WHERE id = ${id}::uuid`;
  }

  async retry(id: string, error: string, availableAt: Date): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE outbox_events
         SET available_at = ${availableAt}, locked_until = NULL, last_error = ${error}
       WHERE id = ${id}::uuid`;
  }

  /**
   * What the worker's health looks like from outside: how much is waiting, how old the oldest waiting
   * item is, and when the last one was processed.
   *
   * Without this a stalled worker is invisible: the forward path keeps storing positions, the ack
   * keeps going out, and the map simply stops moving with nothing to say why.
   */
  async health(): Promise<{ pending: number; oldestPendingAgeMs: number | null; lastProcessedAt: Date | null }> {
    const rows = await this.prisma.$queryRaw<Array<{ pending: bigint; oldest_age_ms: number | null; last_processed_at: Date | null }>>`
      SELECT count(*) FILTER (WHERE processed_at IS NULL) AS pending,
             max(EXTRACT(MILLISECONDS FROM (now() - created_at))) FILTER (WHERE processed_at IS NULL) AS oldest_age_ms,
             max(processed_at) AS last_processed_at
        FROM outbox_events`;
    const row = rows[0];
    return {
      pending: Number(row?.pending ?? 0),
      oldestPendingAgeMs: row?.oldest_age_ms === null || row?.oldest_age_ms === undefined ? null : Math.round(Number(row.oldest_age_ms)),
      lastProcessedAt: row?.last_processed_at ?? null,
    };
  }

  /**
   * Writes the work for a batch inside the caller's transaction.
   *
   * `skipDuplicates` on the (device, kind, dedupe_key) index is what makes it idempotent: the same
   * position stored twice - a replay, a forwarder retry - enqueues its work once.
   */
  async enqueue(
    tx: Prisma.TransactionClient,
    items: Array<{ deviceId: string; vehicleId: string | null; kind: OutboxKind; payload: Prisma.InputJsonObject; dedupeKey: string }>,
  ): Promise<number> {
    if (items.length === 0) return 0;
    // Written as one statement rather than a model call, and that is deliberate: this runs inside the
    // caller's transaction, and a deployment whose generated client predates the `OutboxEvent` model
    // would otherwise fail the whole position write with "cannot read properties of undefined
    // (reading 'createMany')" - which is exactly what the lab did on 2026-12-18. Raw SQL keeps the
    // same transactional guarantee and does not depend on when the client was generated.
    const rows = items.map((item) => ({
      device_id: item.deviceId,
      vehicle_id: item.vehicleId,
      kind: item.kind,
      payload: JSON.stringify(item.payload),
      dedupe_key: item.dedupeKey,
    }));
    const inserted = await tx.$executeRaw`
      INSERT INTO outbox_events (device_id, vehicle_id, kind, payload, dedupe_key)
      SELECT x.device_id, x.vehicle_id, x.kind, x.payload::jsonb, x.dedupe_key
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
             AS x(device_id uuid, vehicle_id uuid, kind text, payload jsonb, dedupe_key text)
      ON CONFLICT (device_id, kind, dedupe_key) DO NOTHING`;
    return Number(inserted);
  }
}
