import { Injectable } from '@nestjs/common';
import {
  AttributeValue,
  NormalizedPosition,
  canonicalAttributes,
  isUnverifiedFingerprint,
  positionFingerprint,
  previousPositionFingerprint,
  unverifiedIdentityHash,
} from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';
import { KnownDevice } from './device-repo.service';

/** A record on its way to storage. */
export interface IngestRecord extends NormalizedPosition {
  /**
   * Identity of the record. Computed here from the device IMEI and the record's own content when the
   * caller does not supply one, so the device socket and the Traccar forward path key the same way.
   */
  fingerprint?: string;
  /** Traccar's own position id, set only when the record is replayed from Traccar's storage. */
  traccarPositionId?: bigint | null;
  /** Device time, when the protocol reports a different one from the fix time. */
  deviceTime?: Date;
  /** When Traccar stored the row, on the replay path. NULL on the device socket, which never had one. */
  serverTime?: Date | null;
}

@Injectable()
export class PositionWriter {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores records and returns how many rows were inserted.
   *
   * Duplicates are ignored, so a device resend, a forwarder retry and a replay of the same record
   * are all safe. The identity is the fingerprint; the database enforces it with `ON CONFLICT DO
   * NOTHING`, which is what makes two replays of the same record race safely. A forwarded
   * record also carries Traccar's position id, unique together with its time. The caller can tell how
   * many of its records were already known from `records.length - returned`.
   *
   * This path never writes an `unverified:v1` identity: that value says a historical row's time source
   * is unknown, and a record arriving now always knows its own times. A caller that hands one in is
   * refused rather than stored, because a write path that can produce one has stopped telling a proof
   * from an assumption.
   */
  async save(device: KnownDevice, records: IngestRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    for (const record of records) {
      if (isUnverifiedFingerprint(record.fingerprint)) {
        throw new Error(
          `refusing to store an unverified identity from a write path (${record.fingerprint}); unverified identities are created only by the restore pass`,
        );
      }
    }
    const fresh = await this.withoutLegacyDuplicates(device, records);
    const proven = records.filter((r) => r.traccarPositionId !== null && r.traccarPositionId !== undefined);
    // The rows and their receipts go in one transaction, and the receipt is never written on its own.
    // A receipt says "we hold this Traccar position" and it is what authorises Traccar's retention to
    // delete its copy: written before the insert, or after an insert that failed, it would authorise the
    // deletion of the only copy there is.
    const statements: Prisma.PrismaPromise<{ count: number }>[] = [this.prisma.position.createMany({
      skipDuplicates: true,
      data: fresh.map((p) => ({
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: p.timestamp,
        lat: p.latitude,
        lon: p.longitude,
        speedKmh: p.speedKmh,
        heading: p.heading,
        altitude: p.altitude,
        satellites: p.satellites,
        gpsValid: p.gpsValid,
        attributes: p.attributes as Prisma.InputJsonObject,
        fingerprint: p.fingerprint ?? positionFingerprint(identity(device, p)),
        // Both times, as the identity hashed them. The device time was hashed but never stored before
        // 0026, which is why a row with two different times could not be explained later.
        deviceTime: p.deviceTime ?? p.timestamp,
        traccarPositionId: p.traccarPositionId ?? null,
      })),
    })];
    if (proven.length > 0) {
      // A duplicate is exactly the case the replay cursor cannot prove, so the ones this batch found
      // already stored are receipted as well: they are in this database, which is the claim.
      statements.push(this.prisma.traccarReceipt.createMany({
        skipDuplicates: true,
        data: proven.map((r) => ({
          deviceId: device.id,
          traccarPositionId: r.traccarPositionId as bigint,
          fixtime: r.timestamp,
          servertime: r.serverTime ?? null,
        })),
      }));
    }
    const [inserted] = await this.prisma.$transaction(statements);
    return inserted.count;
  }

  /** One indexed batch lookup for both historical encodings. */
  private async withoutLegacyDuplicates(device: KnownDevice, records: IngestRecord[]): Promise<IngestRecord[]> {
    const legacy = await this.prisma.position.findMany({
      where: { deviceId: device.id, ts: { in: records.map((r) => r.timestamp) } },
      select: { fingerprint: true, ts: true, lat: true, lon: true, speedKmh: true, attributes: true },
    });
    if (legacy.length === 0) return records;
    const byTime = new Map<number, typeof legacy>();
    for (const row of legacy) {
      const time = row.ts.getTime();
      const group = byTime.get(time);
      if (group) group.push(row);
      else byTime.set(time, [row]);
    }
    return records.filter((record) => {
      const group = byTime.get(record.timestamp.getTime());
      if (!group) return true;
      let previous: string | undefined;
      let verified: string | undefined;
      return !group.some((row) => {
        // A six-place digest alone cannot distinguish adjacent fixes.
        if (!sameContent(row, record)) return false;
        if (row.fingerprint === 'legacy') return true;
        // An unverified row assumed a device time it never recorded. A record that arrives with the
        // same content may carry a different one, and the two cannot be told apart from what is
        // stored, so the record is kept: the row is only a duplicate when the arriving record proves
        // the assumption the row made, which is when its own verified hash equals the row's body.
        if (isUnverifiedFingerprint(row.fingerprint)) {
          verified ??= positionFingerprint(identity(device, record));
          return unverifiedIdentityHash(row.fingerprint) === verified;
        }
        previous ??= previousPositionFingerprint(identity(device, record));
        return row.fingerprint === previous;
      });
    });
  }
}

/** True when a stored row and an incoming record describe the same moment of the same vehicle. */
function sameContent(
  row: { lat: number; lon: number; speedKmh: number; attributes: unknown },
  record: IngestRecord,
): boolean {
  if (row.lat.toFixed(7) !== record.latitude.toFixed(7)) return false;
  if (row.lon.toFixed(7) !== record.longitude.toFixed(7)) return false;
  if (row.speedKmh.toFixed(3) !== record.speedKmh.toFixed(3)) return false;
  const stored = canonicalAttributes((row.attributes ?? {}) as Record<string, AttributeValue>);
  return stored === canonicalAttributes(record.attributes);
}

function identity(device: KnownDevice, record: IngestRecord) {
  return {
    imei: device.imei,
    deviceTime: record.deviceTime ?? record.timestamp,
    fixTime: record.timestamp,
    latitude: record.latitude,
    longitude: record.longitude,
    speedKmh: record.speedKmh,
    attributes: record.attributes,
  };
}
