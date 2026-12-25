import { Injectable } from '@nestjs/common';
import { inferIdentifierType, normalizeDeviceIdentifier } from '@awcit/core';
import { PrismaService } from './prisma.service';
import { DeviceSeenNotifier } from './device-seen-notifier.service';

export interface KnownDevice {
  id: string;
  /**
   * The device's primary identifier, which is the historical `devices.imei` column. It is a text
   * identifier, not necessarily an IMEI, and it is never parsed as a number: leading zeros are part
   * of the value and of the identity hash built from it.
   */
  imei: string;
  vehicleId: string | null;
  enabled: boolean;
  /** `direct` (our listener decodes it) or `gateway` (Traccar decodes it and forwards it). */
  route: string;
  /**
   * The protocol the device was registered as, which is also the protocol id Traccar uses for it.
   * A forwarded record names the protocol Traccar actually decoded, and the two are compared.
   */
  protocol: string;
  /** Traccar's id for this device, learned from the forwarded records. */
  traccarDeviceId?: number | null;
  /** What Traccar calls this device. Checked against the identifier a forwarded record carries. */
  traccarUniqueId?: string | null;
  /** SHA-256 hex of the device's optional auth secret; null when not provisioned. */
  authSecretHash?: string | null;
}

const SELECT = {
  id: true,
  imei: true,
  vehicleId: true,
  enabled: true,
  route: true,
  protocol: true,
  traccarDeviceId: true,
  traccarUniqueId: true,
  authSecretHash: true,
} as const;

@Injectable()
export class DeviceRepo {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seen: DeviceSeenNotifier,
  ) {}

  /** Returns the registered device for this identifier, or null (unregistered devices are rejected). */
  async findByImei(imei: string): Promise<KnownDevice | null> {
    return this.prisma.device.findUnique({ where: { imei }, select: SELECT });
  }

  /**
   * The registered device an identifier belongs to, whether it is an IMEI, a serial or something the
   * device was registered under before identifiers had types.
   *
   * The lookup is on `device_identifiers`, not on `devices.imei` alone: a device that answers to a
   * second identifier (a corrected one, or the serial the gateway uses next to the IMEI the label
   * carries) is found by either. The legacy column is still checked, because a row written before the
   * identifier table existed may not have been backfilled yet.
   *
   * Every candidate form is compared, and the comparison is exact on the stored `normalized` key:
   * the digits of the value, and its uppercased form without whitespace. Leading zeros survive both,
   * so `000123` never matches `123`.
   */
  async findByIdentifier(raw: string): Promise<KnownDevice | null> {
    const value = raw.trim();
    if (value === '') return null;
    // The same normalization the identifier row was written with, from the type the value implies:
    // 15 digits is an IMEI and is keyed by its digits, anything else is a serial and is keyed as text.
    const type = inferIdentifierType(value);
    const normalized = normalizeDeviceIdentifier(type, value);
    const digits = value.replace(/[^0-9]/g, '');
    const upper = value.replace(/\s+/g, '').toUpperCase();
    // Only a value that is already all digits may be matched by its digits. A serial such as
    // SN-000123 strips to 000123, and that is another device's own identifier: matching it would put a
    // record on a device the record never named.
    const digitsMatch = type === 'imei';
    const rows = await this.prisma.$queryRaw<KnownDevice[]>`
      SELECT d.id, d.imei, d.vehicle_id AS "vehicleId", d.enabled, d.route, d.protocol,
             d.traccar_device_id AS "traccarDeviceId", d.traccar_unique_id AS "traccarUniqueId",
             d.auth_secret_hash AS "authSecretHash"
        FROM devices d
       WHERE d.imei = ${value}
          OR upper(d.imei) = ${upper}
          OR EXISTS (
               SELECT 1 FROM device_identifiers i
                WHERE i.device_id = d.id
                  AND i.retired_at IS NULL
                  AND (i.value = ${value} OR i.normalized = ${normalized}
                       OR (${digitsMatch} AND i.normalized = ${digits}) OR i.normalized = ${upper}))
       -- The digits-only form is the loosest match there is: a serial like SN-000123 strips to 000123,
       -- which is another device's own identifier. Ranking the matches keeps that fallback from
       -- answering for a device the record never named - the ordering used to be a tie between the two,
       -- so which device a lookup found depended on the order PostgreSQL happened to return.
       ORDER BY
         CASE
           WHEN d.imei = ${value} THEN 0
           WHEN EXISTS (
                 SELECT 1 FROM device_identifiers i
                  WHERE i.device_id = d.id
                    AND i.retired_at IS NULL
                    AND (i.value = ${value} OR i.normalized = ${normalized} OR i.normalized = ${upper})) THEN 1
           WHEN upper(d.imei) = ${upper} THEN 2
           ELSE 3
         END,
         d.created_at
       LIMIT 1`;
    return rows[0] ?? null;
  }

  /**
   * Remembers what Traccar calls this device and which id it gave it, learned from a forwarded record.
   *
   * Both are written together: an id with no identifier next to it is the mapping that could not be
   * checked, which is the state this pair exists to end. Written only when something changes, so the
   * hot path does not pay for an update per record.
   *
   * The two columns are unique (migrations 0031 and 0032), so a second device claiming the same
   * Traccar id or identifier is refused by the database rather than silently overwriting the pairing
   * that is already there. That is reported as `conflict` and the caller refuses the records: it is a
   * contradiction between two devices, and the one thing it must not do is pick a winner.
   *
   * A binding that already exists is never replaced here, not even by an id no other device holds.
   * Traccar's ids are not ours: a reinstalled Traccar hands out fresh ones, and a record carrying a
   * different id for a device we already bound is evidence of a change nobody has reconciled. It is
   * reported as `binding-changed` and the caller refuses the records; moving the binding is a
   * decision with an operator behind it, not a side effect of the next packet that arrives.
   */
  async rememberTraccarId(
    device: KnownDevice,
    traccarDeviceId: number | null,
    traccarUniqueId?: string | null,
  ): Promise<'ok' | 'conflict' | 'binding-changed'> {
    const id = traccarDeviceId ?? null;
    const unique = traccarUniqueId ?? null;
    // `?? null` matters: a work-list row built before the column existed carries undefined, and
    // undefined !== null would read as "already bound".
    const boundId = device.traccarDeviceId ?? null;
    const boundUnique = device.traccarUniqueId ?? null;
    if (id !== null && boundId !== null && id !== boundId) return 'binding-changed';
    const idChanged = id !== null && id !== boundId;
    const uniqueChanged = unique !== null && unique !== boundUnique;
    if (!idChanged && !uniqueChanged) return 'ok';
    try {
      // Conditional on the exact state this decision was read from: the row is only written if it
      // still has the binding we looked at. Two requests that both saw "unbound" therefore cannot
      // both write - the second one matches no row, and the row is read back to say what happened.
      const written = await this.prisma.device.updateMany({
        where: { id: device.id, traccarDeviceId: boundId, traccarUniqueId: boundUnique },
        data: {
          ...(idChanged ? { traccarDeviceId: id } : {}),
          ...(uniqueChanged ? { traccarUniqueId: unique } : {}),
        },
      });
      if (written.count === 0) {
        const fresh = await this.prisma.device.findUnique({
          where: { id: device.id },
          select: { traccarDeviceId: true, traccarUniqueId: true },
        });
        // Someone wrote first. This request only succeeded if the row now holds every value it was
        // given: both halves of the pairing, and not only the half it wanted to change. A request that
        // found the id already correct and only wanted to store the identifier must still find the
        // identifier it asked for - the other writer may have stored a different one in between, and
        // reading back only what this request meant to write would call that a success.
        const freshId = fresh?.traccarDeviceId ?? null;
        const freshUnique = fresh?.traccarUniqueId ?? null;
        const idHeld = id === null || freshId === id;
        const uniqueHeld = unique === null || freshUnique === unique;
        if (!fresh || !idHeld || !uniqueHeld) return 'binding-changed';
        // The write landed under this request's name, so the caller's view is brought up to the row
        // it is now working with instead of keeping the state it read before the race.
        device.traccarDeviceId = freshId;
        device.traccarUniqueId = freshUnique;
        return 'ok';
      }
    } catch (err) {
      // P2002: another device already holds this Traccar id or identifier.
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') return 'conflict';
      throw err;
    }
    if (idChanged) device.traccarDeviceId = id;
    if (uniqueChanged) device.traccarUniqueId = unique;
    return 'ok';
  }

  /**
   * Enabled gateway devices Traccar has no id for yet: the linker's work list.
   *
   * Only gateway devices: a direct device is never registered in Traccar, so asking for its id is
   * asking Traccar to hold a device it must not decode.
   *
   * Ordered by when the linker last tried them, oldest first, so a device that fails every attempt
   * goes to the back of the queue instead of holding up every device behind it.
   */
  async listUnlinked(
    limit: number,
  ): Promise<
    Array<{
      id: string;
      imei: string;
      name: string;
      protocol: string;
      traccarDeviceId: number | null;
      traccarUniqueId: string | null;
    }>
  > {
    const rows = await this.prisma.device.findMany({
      where: { enabled: true, route: 'gateway', traccarDeviceId: null, protocol: { in: await this.activeProtocols() } },
      // The binding columns come along because the write is conditional on them: a row that changed
      // since this read must not be written.
      select: { id: true, imei: true, protocol: true, traccarDeviceId: true, traccarUniqueId: true, vehicle: { select: { name: true } } },
      take: limit,
      orderBy: [{ linkAttemptedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      imei: r.imei,
      name: r.vehicle?.name ?? r.imei,
      protocol: r.protocol,
      traccarDeviceId: r.traccarDeviceId,
      traccarUniqueId: r.traccarUniqueId,
    }));
  }

  /** How many enabled gateway devices still have no Traccar id: the queue, not one batch. */
  async countUnlinked(): Promise<number> {
    return this.prisma.device.count({
      where: { enabled: true, route: 'gateway', traccarDeviceId: null, protocol: { in: await this.activeProtocols() } },
    });
  }

  /** Records that the linker tried these devices just now, whatever the outcome. */
  async markLinkAttempts(deviceIds: string[]): Promise<void> {
    if (deviceIds.length === 0) return;
    await this.prisma.$executeRaw`
      UPDATE devices SET link_attempted_at = now() WHERE id = ANY(${deviceIds}::uuid[])`;
  }

  /**
   * Every enabled gateway device Traccar has an id for: the replay job's work list, keyed by our own
   * id. A direct device is not Traccar's to hold, so its positions are never read back from there.
   */
  /**
   * The protocols an operator has switched on. An allowlist, not a list of exclusions.
   *
   * A protocol with no row is not on this list: the release's projection writes those rows, so a
   * missing one means this deployment cannot say the protocol may report, and the paths that read
   * from Traccar stay away from it until the projection has run and the row says `active`. The list
   * is empty on a database that has not been provisioned yet, which defers everything and is the
   * safe answer - a replay that runs against an unprovisioned database is the one case where "no
   * devices" is indistinguishable from "every protocol switched off", and both must stop.
   */
  private async activeProtocols(): Promise<string[]> {
    const rows = await this.prisma.protocol.findMany({
      where: { operationalStatus: 'active' },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async listForReplay(): Promise<Array<{ id: string; imei: string; traccarDeviceId: number; protocol: string }>> {
    const rows = await this.prisma.device.findMany({
      // A protocol an operator switched off is not replayed. Replay is the historical recovery path,
      // and it must not put a suspended family's rows into the live tables, nor write receipts that
      // claim a row was processed while the protocol is off. The device keeps its cursor exactly
      // where it was, so switching the protocol back on resumes from the same place - nothing is
      // skipped, and nothing is marked as done. A protocol with no row at all keeps replaying: an
      // absent row is a deployment that has not run its projection yet, and stopping historical
      // recovery over it would look like data loss rather than a decision.
      where: { enabled: true, route: 'gateway', traccarDeviceId: { not: null }, protocol: { in: await this.activeProtocols() } },
      select: { id: true, imei: true, traccarDeviceId: true, protocol: true },
    });
    return rows.map((r) => ({ id: r.id, imei: r.imei, traccarDeviceId: r.traccarDeviceId as number, protocol: r.protocol }));
  }

  /**
   * Enabled gateway devices with no Traccar id. The replay job cannot ask Traccar about these, so
   * their positions are invisible to it; they are recorded as waiting for recovery rather than
   * skipped. A direct device is not in this list: its positions never go through Traccar at all.
   */
  async listUnmapped(): Promise<Array<{ id: string; imei: string }>> {
    return this.prisma.device.findMany({
      // Same rule as `listForReplay`: linking a device to Traccar for a switched-off protocol would
      // register it there and start pulling its history for a family that may not report.
      where: { enabled: true, route: 'gateway', traccarDeviceId: null, protocol: { in: await this.activeProtocols() } },
      select: { id: true, imei: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Marks a device as reporting now, and tells the open screens.
   *
   * This is the only place a device becomes "seen", so it is also the only place that announces it:
   * every live path goes through here, and the replay path never does. A device with no vehicle is
   * marked the same way - the column is about the device, not about where its positions are shown.
   *
   * The write is conditional, not a plain assignment: two records can arrive out of order, and a
   * slower write carrying an earlier moment must not move "last contact" backwards. `GREATEST` keeps
   * the later of the two in one statement, so there is no read-then-write window, and the value the
   * database actually holds is what the screens are told.
   */
  async touch(deviceId: string, options: { validFix?: boolean } = {}): Promise<void> {    const at = new Date();
    const rows = await this.prisma.$queryRaw<Array<{ last_seen_at: Date | null }>>`
      UPDATE devices
         SET last_seen_at = GREATEST(last_seen_at, ${at})
       WHERE id = ${deviceId}::uuid
      RETURNING last_seen_at`;
    const stored = rows[0]?.last_seen_at ?? null;
    // No row means the device was deleted while its record was being stored: nothing to announce.
    if (stored) this.seen.mark(deviceId, stored, options.validFix === true);
  }

  /**
   * Records that this device sent a record whose own clock was in the future, and it was refused.
   *
   * The write is the only trace of the refusal: the record itself is dropped before it is stored, so
   * without this a device that is connected and transmitting would look like one waiting for its
   * first fix. `GREATEST` keeps the latest refusal for the same reason `touch` keeps the latest
   * sighting - packets can arrive out of order and the screen wants the most recent fact, not the
   * last one written. A failure here must not cost the packet: the caller treats it as best effort.
   */
  async markFutureRejected(deviceId: string): Promise<void> {
    const at = new Date();
    await this.prisma.$executeRaw`
      UPDATE devices
         SET future_rejected_at = GREATEST(future_rejected_at, ${at})
       WHERE id = ${deviceId}::uuid`;
  }
}
