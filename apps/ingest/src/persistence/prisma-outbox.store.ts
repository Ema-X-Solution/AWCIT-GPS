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
  /** How many of a device's jobs one claim may take: enough to group, few enough to share the claim. */
  private static readonly PER_DEVICE_PER_CLAIM = 8;

  constructor(private readonly prisma: PrismaService) {}

  async claim(limit: number): Promise<OutboxEvent[]> {
    // Two steps in one statement: take a lease on each device that has work due, then take that
    // device's next row. The lease is what makes "one worker per device" true under concurrency - the
    // `ON CONFLICT ... WHERE locked_until < now()` returns only the devices this worker actually took,
    // so a second worker gets nothing for a device the first is already working.
    const rows = await this.prisma.$queryRaw<Array<{
      id: string;
      device_id: string;
      vehicle_id: string | null;
      kind: string;
      payload: unknown;
      attempts: number;
      available_at: Date;
      lease_token: string;
      kind_rank: number;
      created_at: Date;
    }>>`
      WITH ranked AS (
        -- A job's place in its device's queue is the position's own time, not the moment the row was
        -- written. Rows written by one transaction share created_at to the millisecond, so ordering
        -- by it fell through to kind_rank and then to a random uuid: a batch's positions were handled
        -- in no particular order. The payload carries the position's own timestamp, so that is what
        -- orders them; kind_rank then keeps state before notify before rules for one position, and
        -- created_at and id only break ties the payload cannot (two rows for one instant).
        SELECT e.id, e.device_id, e.created_at, e.kind_rank,
               (e.payload->'records'->0->>'timestamp')::timestamptz AS payload_ts,
               row_number() OVER (PARTITION BY e.device_id
                                  ORDER BY (e.payload->'records'->0->>'timestamp')::timestamptz,
                                           e.kind_rank, e.created_at, e.id) AS rn
          FROM outbox_events e
         WHERE e.processed_at IS NULL
           -- Available now, or deferred work whose device has since been linked to a vehicle: the
           -- deferral is a wait for the link, not for a clock. The timer only remains as the fallback
           -- for a device that is never linked.
           -- A job waiting for its device to be linked is released by the link; a job waiting for a
           -- retry waits for its own time, linked device or not. The two waits are different states and
           -- conflating them let a failed job on a linked device be retried immediately.
           AND (e.available_at <= now()
                OR (e.deferred_until_link
                    AND EXISTS (SELECT 1 FROM devices d WHERE d.id = e.device_id AND d.vehicle_id IS NOT NULL)))
           AND (e.locked_until IS NULL OR e.locked_until < now())
      ),
      candidates AS (
        -- A device's earliest few jobs, in the order the device produced them, so a claim carries
        -- several positions of one device and the grouped handler has something to group. Capping it
        -- per device keeps one busy device from filling the whole claim and starving the others.
        SELECT id, device_id, created_at, kind_rank, payload_ts
          FROM ranked
         WHERE rn <= ${PrismaOutboxStore.PER_DEVICE_PER_CLAIM}
         ORDER BY device_id, payload_ts, kind_rank, created_at, id
         LIMIT ${limit}
      ),
      leased AS (
        INSERT INTO outbox_device_leases (device_id, locked_until, token)
        -- The DISTINCT has to be over the device alone: with the random token in the select list every
        -- row would be distinct and the same device would be inserted twice in one statement, which
        -- Postgres refuses ("cannot affect row a second time").
        SELECT d.device_id, now() + make_interval(secs => ${PrismaOutboxStore.LOCK_SECONDS}), gen_random_uuid()
          FROM (SELECT DISTINCT device_id FROM candidates) d
        ON CONFLICT (device_id) DO UPDATE
           SET locked_until = EXCLUDED.locked_until, token = EXCLUDED.token
         WHERE outbox_device_leases.locked_until < now()
        RETURNING device_id, token
      )
      UPDATE outbox_events e
         SET locked_until = now() + make_interval(secs => ${PrismaOutboxStore.LOCK_SECONDS}),
             attempts = e.attempts + 1
        FROM candidates c
        JOIN leased l ON l.device_id = c.device_id
       WHERE e.id = c.id
      RETURNING e.id, e.device_id,
                -- The vehicle the device has now, not the one it had when the work was written: a job
                -- created before the device was linked must act on the vehicle the link produced.
                COALESCE((SELECT d.vehicle_id FROM devices d WHERE d.id = e.device_id), e.vehicle_id) AS vehicle_id,
                e.kind, e.kind_rank, e.created_at, e.payload, e.attempts, e.available_at, l.token AS lease_token`;
    // `UPDATE … RETURNING` does not promise row order, and the worker groups consecutive rows of one
    // device. Ordering here is what makes the grouping and the per-device sequence true - by the
    // position's own time first, the same key the claim used, so the two cannot disagree.
    const payloadTs = (payload: unknown): number => {
      const raw = typeof payload === 'string' ? JSON.parse(payload) : payload;
      const stamp = (raw as { records?: Array<{ timestamp?: string }> } | null)?.records?.[0]?.timestamp;
      const at = stamp ? Date.parse(stamp) : NaN;
      return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
    };
    const ordered = [...rows].sort((a, b) =>
      a.device_id.localeCompare(b.device_id) ||
      payloadTs(a.payload) - payloadTs(b.payload) ||
      (a.kind_rank ?? 0) - (b.kind_rank ?? 0) ||
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
      a.id.localeCompare(b.id));
    return ordered.map((row) => ({
      id: row.id,
      deviceId: row.device_id,
      vehicleId: row.vehicle_id,
      kind: row.kind as OutboxKind,
      payload: row.payload,
      attempts: row.attempts,
      availableAt: row.available_at,
      leaseToken: row.lease_token,
    }));
  }

  async complete(id: string, leaseToken: string): Promise<boolean> {
    // Lease-guarded: if the lease expired while the handler ran, another worker may already be working
    // this device, and this one must not record the job as done. The update matching nothing is how it
    // finds out.
    const changed = await this.prisma.$executeRaw`
      UPDATE outbox_events SET processed_at = now(), locked_until = NULL, last_error = NULL
       WHERE id = ${id}::uuid AND locked_until > now()
         AND EXISTS (
           SELECT 1 FROM outbox_device_leases l, outbox_events e
            WHERE e.id = ${id}::uuid AND l.device_id = e.device_id AND l.token = ${leaseToken}::uuid)`;
    await this.prisma.$executeRaw`
      UPDATE outbox_device_leases l SET locked_until = now()
        FROM outbox_events e
       WHERE e.id = ${id}::uuid AND l.device_id = e.device_id AND l.token = ${leaseToken}::uuid`;
    return Number(changed) > 0;
  }

  /**
   * Settle a device's finished jobs in one statement, and release its lease once.
   *
   * One round trip per job was the worker's whole cost at 200 devices: 53 jobs/s is what three
   * statements per job buys. The lease guard is the same as `complete` - a job whose lease expired is
   * not marked done by the worker that lost it.
   */
  async completeMany(ids: string[], deviceId: string, leaseToken: string): Promise<number> {
    if (ids.length === 0) return 0;
    // Ownership is the token, not the clock: a worker whose lease expired and was taken by another
    // still has a future `locked_until` on the row, because the new holder wrote it.
    const done = await this.prisma.$executeRaw`
      UPDATE outbox_events SET processed_at = now(), locked_until = NULL, last_error = NULL
       WHERE id = ANY(${ids}::uuid[]) AND processed_at IS NULL AND locked_until > now()
         AND EXISTS (SELECT 1 FROM outbox_device_leases l
                      WHERE l.device_id = ${deviceId}::uuid AND l.token = ${leaseToken}::uuid)`;
    await this.prisma.$executeRaw`
      UPDATE outbox_device_leases SET locked_until = now()
       WHERE device_id = ${deviceId}::uuid AND token = ${leaseToken}::uuid`;
    return Number(done);
  }

  /**
   * Postpone work that has nothing to act on yet - a device not linked to a vehicle - without counting
   * an attempt. It stays pending, so the link arriving later still runs it, in order.
   */
  async defer(ids: string[], deviceId: string, availableAt: Date, leaseToken: string): Promise<void> {
    if (ids.length === 0) return;
    await this.prisma.$executeRaw`
      UPDATE outbox_events SET available_at = ${availableAt}, deferred_until_link = true, locked_until = NULL
       WHERE id = ANY(${ids}::uuid[]) AND processed_at IS NULL
         AND EXISTS (SELECT 1 FROM outbox_device_leases l
                      WHERE l.device_id = ${deviceId}::uuid AND l.token = ${leaseToken}::uuid)`;
    await this.prisma.$executeRaw`
      UPDATE outbox_device_leases SET locked_until = now()
       WHERE device_id = ${deviceId}::uuid AND token = ${leaseToken}::uuid`;
  }

  async retry(id: string, error: string, availableAt: Date, leaseToken: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE outbox_events
         SET available_at = ${availableAt}, deferred_until_link = false, locked_until = NULL, last_error = ${error}
       WHERE id = ${id}::uuid
         AND EXISTS (SELECT 1 FROM outbox_device_leases l
                      WHERE l.device_id = outbox_events.device_id AND l.token = ${leaseToken}::uuid)`;
    await this.prisma.$executeRaw`
      UPDATE outbox_device_leases l SET locked_until = now()
        FROM outbox_events e
       WHERE e.id = ${id}::uuid AND l.device_id = e.device_id AND l.token = ${leaseToken}::uuid`;
  }

  /**
   * Deletes completed work older than the replay window, and nothing else.
   *
   * The row is the dedupe record as well as the work: deleting one means the same position can be
   * enqueued again, and a replay of that window would then run its rules a second time. So the cutoff
   * is the replay window itself - anything a replay could still bring back keeps its row. Pending work
   * is never touched, whatever its age.
   */
  async purgeProcessed(olderThanMs: number): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM outbox_events
       WHERE processed_at IS NOT NULL
         AND processed_at < now() - make_interval(secs => ${Math.round(olderThanMs / 1000)})`;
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
             max(EXTRACT(EPOCH FROM (now() - created_at)) * 1000) FILTER (WHERE processed_at IS NULL) AS oldest_age_ms,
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
    // state, then notify, then rules: the order a position's work has to happen in.
    const rank: Record<OutboxKind, number> = { state: 0, notify: 1, rules: 2 };
    const rows = items.map((item) => ({
      device_id: item.deviceId,
      vehicle_id: item.vehicleId,
      kind: item.kind,
      kind_rank: rank[item.kind],
      payload: JSON.stringify(item.payload),
      dedupe_key: item.dedupeKey,
    }));
    const inserted = await tx.$executeRaw`
      INSERT INTO outbox_events (device_id, vehicle_id, kind, kind_rank, payload, dedupe_key)
      SELECT x.device_id, x.vehicle_id, x.kind, x.kind_rank, x.payload::jsonb, x.dedupe_key
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
             AS x(device_id uuid, vehicle_id uuid, kind text, kind_rank integer, payload jsonb, dedupe_key text)
      ON CONFLICT (device_id, kind, dedupe_key) DO NOTHING`;
    return Number(inserted);
  }
}
