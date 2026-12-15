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
    // The receipt is written for every record that carries Traccar's id, including the ones this batch
    // found already stored: a duplicate is exactly the case the replay cursor cannot prove, and Traccar
    // may only delete a position whose copy here is proven.
    await this.receipt(device, records);
    if (fresh.length === 0) return 0;
    const result = await this.prisma.position.createMany({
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
    });
    return result.count;
  }

  /**
   * Records that this Traccar position is held here, one row per position id.
   *
   * Nothing to do on the device socket: those records never came from Traccar's buffer, so there is
   * nothing to release. A record whose Traccar id is 0 or absent is left alone for the same reason -
   * Traccar had not stored it yet, so it is not in the buffer to be trimmed.
   */
  private async receipt(device: KnownDevice, records: IngestRecord[]): Promise<void> {
    const proven = records.filter((r) => r.traccarPositionId !== null && r.traccarPositionId !== undefined);
    if (proven.length === 0) return;
    await this.prisma.traccarReceipt.createMany({
      skipDuplicates: true,
      data: proven.map((r) => ({
        deviceId: device.id,
        traccarPositionId: r.traccarPositionId as bigint,
        fixtime: r.timestamp,
        servertime: r.serverTime ?? null,
      })),
    });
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
