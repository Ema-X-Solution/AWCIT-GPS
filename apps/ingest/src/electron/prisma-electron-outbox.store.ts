import { Injectable } from '@nestjs/common';
import { AttributeValue } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../persistence/prisma.service';
import {
  ElectronOutboxRow,
  ElectronOutboxStore,
  ElectronSettlement,
  throttleCandidates,
} from './electron-outbox';

/**
 * The Electron queue as PostgreSQL holds it.
 *
 * Two properties are the whole reason this is SQL rather than a model call:
 *
 * 1. `FOR UPDATE SKIP LOCKED` in the claim, so two workers never take the same row. Without it two
 *    passes overlap, both build the same event and the partner receives it twice - which their own
 *    de-duplication would catch, but only for events that share a device and a time, and only after
 *    we had already sent them.
 * 2. The enqueue runs inside the caller's transaction, the one that wrote the positions. That is what
 *    makes "a stored position is always in the queue" true, and it is also what makes the group switch
 *    exact: the insert joins the vehicle's group and its `electron_enabled`, so a car in a group nobody
 *    switched on - or in no group at all - contributes zero rows without a single read of its own.
 */
@Injectable()
export class PrismaElectronOutboxStore implements ElectronOutboxStore {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Claims what is due, oldest first, and brings back the position each row describes.
   *
   * The position is joined here rather than read per row: one statement answers the whole batch, and
   * a row whose position is no longer stored comes back with a null position, which the worker settles
   * as failed instead of sending an event it cannot build.
   */
  async claim(limit: number, now: Date, lockSeconds = 120): Promise<ElectronOutboxRow[]> {
    const rows = await this.prisma.$queryRaw<Array<{
      id: string;
      device_id: string;
      unit_id: string;
      ts: Date;
      fingerprint: string;
      vehicle_id: string | null;
      attempts: number;
      lat: number | null;
      lon: number | null;
      speed_kmh: number | null;
      heading: number | null;
      altitude: number | null;
      satellites: number | null;
      gps_valid: boolean | null;
      attributes: unknown;
    }>>`
      WITH due AS (
        SELECT o.id
          FROM electron_outbox o
         WHERE o.status = 'pending'
           AND o.available_at <= ${now.toISOString()}::timestamptz
           AND (o.locked_until IS NULL OR o.locked_until < ${now.toISOString()}::timestamptz)
         ORDER BY o.ts, o.id
         LIMIT ${limit}
         FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE electron_outbox e
           SET locked_until = ${now.toISOString()}::timestamptz + make_interval(secs => ${lockSeconds}),
               attempts = e.attempts + 1
          FROM due
         WHERE e.id = due.id
        RETURNING e.id, e.device_id, e.unit_id, e.ts, e.fingerprint, e.vehicle_id, e.attempts
      )
      SELECT c.id, c.device_id, c.unit_id, c.ts, c.fingerprint, c.vehicle_id, c.attempts,
             p.lat, p.lon, p.speed_kmh, p.heading, p.altitude, p.satellites, p.gps_valid, p.attributes
        FROM claimed c
        LEFT JOIN positions p
          ON p.vehicle_id = c.vehicle_id
         AND p.ts = c.ts
         AND p.fingerprint = c.fingerprint
       ORDER BY c.ts, c.id`;
    return rows.map((row) => ({
      id: row.id,
      deviceId: row.device_id,
      unitId: row.unit_id,
      ts: new Date(row.ts),
      fingerprint: row.fingerprint,
      vehicleId: row.vehicle_id,
      attempts: row.attempts,
      position:
        row.lat === null || row.lon === null
          ? null
          : {
              timestamp: new Date(row.ts),
              latitude: Number(row.lat),
              longitude: Number(row.lon),
              speedKmh: Number(row.speed_kmh ?? 0),
              heading: Number(row.heading ?? 0),
              altitude: row.altitude === null ? null : Number(row.altitude),
              satellites: row.satellites === null ? null : Number(row.satellites),
              gpsValid: Boolean(row.gps_valid),
              attributes: (row.attributes ?? {}) as Record<string, AttributeValue>,
            },
    }));
  }

  /**
   * Records a whole batch's fate in one statement.
   *
   * Only rows still `pending` are touched: a row another worker has already settled (or a lease that
   * expired and was taken) keeps what the holder that finished it wrote, instead of being overwritten
   * by a worker that came late.
   */
  async settle(settlements: ElectronSettlement[], now: Date): Promise<number> {
    if (settlements.length === 0) return 0;
    const rows = settlements.map((s) => ({
      id: s.id,
      status: s.status,
      http_status: s.httpStatus ?? null,
      event_id: s.eventId ?? null,
      last_error: s.lastError ?? null,
      available_at: s.availableAt ? s.availableAt.toISOString() : null,
    }));
    const changed = await this.prisma.$executeRaw`
      UPDATE electron_outbox e
         SET status = x.status,
             http_status = COALESCE(x.http_status, e.http_status),
             electron_event_id = COALESCE(x.event_id, e.electron_event_id),
             last_error = x.last_error,
             available_at = COALESCE(x.available_at::timestamptz, e.available_at),
             processed_at = CASE WHEN x.status = 'pending' THEN NULL ELSE ${now.toISOString()}::timestamptz END,
             locked_until = NULL
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
             AS x(id uuid, status text, http_status integer, event_id text, last_error text, available_at text)
       WHERE e.id = x.id AND e.status = 'pending'`;
    return Number(changed);
  }

  /**
   * Everything past the guide's 24 hour window is expired, not retried: Electron refuses those events
   * whatever we do, and a row that keeps being claimed takes a batch slot from a position that could
   * still arrive. A row currently leased by a worker is left alone; the lease expires and the sweep
   * catches it next pass.
   */
  async expire(cutoff: Date): Promise<number> {
    const changed = await this.prisma.$executeRaw`
      UPDATE electron_outbox
         SET status = 'expired', processed_at = now(), locked_until = NULL,
             last_error = 'older than the 24 hour window'
       WHERE status = 'pending'
         AND ts < ${cutoff.toISOString()}::timestamptz
         AND (locked_until IS NULL OR locked_until < now())`;
    return Number(changed);
  }

  /**
   * Writes the queue rows for a batch of stored positions, inside the caller's transaction.
   *
   * The join is the switch, and it reads live state rather than a decision taken earlier: a car whose
   * group has `electron_enabled` on is queued, a car in a group that is off or in no group at all
   * produces no row. That is what makes "add a car to the group and it starts, take it out and it
   * stops" true without a second step anywhere - there is nothing to remember to update.
   *
   * `unit_id` is the car's own override when it has one and the device's IMEI otherwise, resolved here
   * so the queue row carries the identifier that will actually be sent.
   *
   * `ON CONFLICT DO NOTHING` on the position's own identity makes a replay, a backfill and a live
   * record one row.
   *
   * Invalid fixes are skipped: a device that has no GPS fix reports 0,0, and forwarding that would put
   * a truck in the Gulf of Guinea. The partner's `fix_status` covers the case where a fix is lost while
   * a position is still real; a record with no coordinates at all is not a position.
   */
  async enqueuePositions(
    tx: Prisma.TransactionClient,
    device: { imei: string; vehicleId: string | null },
    records: Array<{ ts: Date; fingerprint: string; gpsValid: boolean; speedKmh: number; ignition: boolean }>,
  ): Promise<number> {
    const candidates = records
      .filter((r) => r.gpsValid)
      .map((r) => ({ ts: r.ts, fingerprint: r.fingerprint, speedKmh: r.speedKmh, ignition: r.ignition }));
    if (candidates.length === 0) return 0;

    // The rate the partner asks for, measured against the last position already queued for this
    // device. One read inside the caller's transaction, before the insert: the batch's own rows are
    // invisible to the statement that writes them, so the chain has to be walked here.
    const lastQueued = await tx.$queryRaw<Array<{ ts: Date | null }>>`
      SELECT max(o.ts) AS ts
        FROM electron_outbox o
       WHERE o.device_id = ${device.imei}
         AND o.ts < ${candidates.reduce((min, c) => (c.ts < min ? c.ts : min), candidates[0].ts).toISOString()}::timestamptz`;
    const kept = throttleCandidates(candidates, lastQueued[0]?.ts ? new Date(lastQueued[0].ts) : null);
    if (kept.length === 0) return 0;

    const rows = kept.map((r) => ({
      ts: r.ts.toISOString(),
      fingerprint: r.fingerprint,
      moving: r.speedKmh > 0 || r.ignition,
    }));
    // The join is the group switch; the NOT EXISTS is the same rate rule against rows another
    // transaction has already committed (the batch's own rows are handled above). A position skipped
    // by either rule leaves no row at all.
    const inserted = await tx.$executeRaw`
      INSERT INTO electron_outbox (device_id, ts, fingerprint, vehicle_id, unit_id)
      SELECT ${device.imei}, x.ts::timestamptz, x.fingerprint, v.id,
             COALESCE(v.electron_unit_id, ${device.imei})
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(ts text, fingerprint text, moving boolean)
        JOIN vehicles v ON v.id = ${device.vehicleId}::uuid
        JOIN vehicle_groups g ON g.id = v.group_id AND g.electron_enabled
       WHERE NOT EXISTS (
               SELECT 1 FROM electron_outbox o
                WHERE o.device_id = ${device.imei}
                  AND o.ts < x.ts::timestamptz
                  AND o.ts > x.ts::timestamptz
                             - make_interval(secs => CASE WHEN x.moving THEN 30 ELSE 3600 END))
      ON CONFLICT (device_id, ts, fingerprint) DO NOTHING`;
    return Number(inserted);
  }

  /**
   * Queues the last hours of stored positions for the vehicles in the switched-on groups.
   *
   * This is the command's whole job: it reads what we already stored and enqueues it, and the worker
   * sends it. The window is capped at the guide's 24 hours by the caller, because an older event is
   * refused by the partner however we send it.
   */
  async backfill(from: Date, to: Date, limit: number): Promise<number> {
    // The candidates come back ordered by device and time so the rate can be walked per vehicle; the
    // window itself is the guide's 24 hours, which the caller enforces.
    const candidates = await this.prisma.$queryRaw<Array<{
      device_id: string;
      vehicle_id: string;
      unit_id: string;
      ts: Date;
      fingerprint: string;
      speed_kmh: number;
      moving: boolean;
    }>>`
      SELECT d.imei AS device_id, v.id AS vehicle_id, COALESCE(v.electron_unit_id, d.imei) AS unit_id,
             p.ts, p.fingerprint, p.speed_kmh,
             (p.speed_kmh > 0 OR COALESCE(p.attributes->>'ignition', 'false') IN ('true', '1')) AS moving
        FROM positions p
        JOIN devices d ON d.id = p.device_id
        JOIN vehicles v ON v.id = p.vehicle_id
        JOIN vehicle_groups g ON g.id = v.group_id AND g.electron_enabled
       WHERE p.ts >= ${from.toISOString()}::timestamptz AND p.ts <= ${to.toISOString()}::timestamptz AND p.gps_valid
       ORDER BY d.imei, p.ts
       LIMIT ${limit}`;
    if (candidates.length === 0) return 0;

    // Where each vehicle's queue stood before the window: the backfill must keep the rate across the
    // boundary, or a window that starts seconds after the last live event would queue a second one.
    const seeds = await this.prisma.$queryRaw<Array<{ device_id: string; ts: Date }>>`
      SELECT device_id, max(ts) AS ts
        FROM electron_outbox
       WHERE ts < ${from.toISOString()}::timestamptz
       GROUP BY device_id`;
    const lastByDevice = new Map(seeds.map((s) => [s.device_id, new Date(s.ts)]));

    const byDevice = new Map<string, typeof candidates>();
    for (const row of candidates) {
      const list = byDevice.get(row.device_id);
      if (list) list.push(row);
      else byDevice.set(row.device_id, [row]);
    }

    const rows: Array<{ device_id: string; vehicle_id: string; unit_id: string; ts: string; fingerprint: string }> = [];
    for (const [deviceId, list] of byDevice) {
      const kept = throttleCandidates(
        list.map((r) => ({ ...r, moving: r.moving })),
        lastByDevice.get(deviceId) ?? null,
      );
      for (const row of kept) {
        rows.push({
          device_id: row.device_id,
          vehicle_id: row.vehicle_id,
          unit_id: row.unit_id,
          ts: row.ts.toISOString(),
          fingerprint: row.fingerprint,
        });
      }
    }
    if (rows.length === 0) return 0;

    const inserted = await this.prisma.$executeRaw`
      INSERT INTO electron_outbox (device_id, ts, fingerprint, vehicle_id, unit_id)
      SELECT x.device_id, x.ts::timestamptz, x.fingerprint, x.vehicle_id::uuid, x.unit_id
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
             AS x(device_id text, ts text, fingerprint text, vehicle_id text, unit_id text)
      ON CONFLICT (device_id, ts, fingerprint) DO NOTHING`;
    return Number(inserted);
  }

  /** What the queue holds, by status. The worker's health line and the operator's view. */
  async stats(): Promise<Array<{ status: string; count: number }>> {
    const rows = await this.prisma.$queryRaw<Array<{ status: string; count: bigint }>>`
      SELECT status, count(*) AS count FROM electron_outbox GROUP BY status ORDER BY status`;
    return rows.map((r) => ({ status: r.status, count: Number(r.count) }));
  }
}
