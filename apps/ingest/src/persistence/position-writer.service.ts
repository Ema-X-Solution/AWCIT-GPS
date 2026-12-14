import { Injectable } from '@nestjs/common';
import { AttributeValue, NormalizedPosition, canonicalAttributes, positionFingerprint } from '@awcit/core';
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
}

@Injectable()
export class PositionWriter {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores records and returns how many rows were inserted.
   *
   * Duplicates are ignored, so a device resend, a forwarder retry and a replay of the same record
   * are all safe. The identity is the fingerprint; the database enforces it with `ON CONFLICT DO
   * NOTHING`, which is what makes two replays of the same record race safely. Until the phase-2 key
   * change the primary key is still (device, time), so two *different* records inside one
   * millisecond still collapse into one row - a known limitation that phase 2 closes. A forwarded
   * record also carries Traccar's position id, unique together with its time. The caller can tell how
   * many of its records were already known from `records.length - returned`.
   */
  async save(device: KnownDevice, records: IngestRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const fresh = await this.withoutLegacyDuplicates(device, records);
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
        fingerprint:
          p.fingerprint ??
          positionFingerprint({
            imei: device.imei,
            deviceTime: p.deviceTime ?? p.timestamp,
            fixTime: p.timestamp,
            latitude: p.latitude,
            longitude: p.longitude,
            speedKmh: p.speedKmh,
            attributes: p.attributes,
          }),
        traccarPositionId: p.traccarPositionId ?? null,
      })),
    });
    return result.count;
  }

  /**
   * Drops records that the migration left behind under the old key, but only when they are the same
   * record.
   *
   * Rows written before the identity change carry the constant 'legacy' fingerprint, so a record that
   * arrives again computes a real hash and would take a second row beside its own history. The old key
   * was (device, time), which is not enough to decide: a device can send two different records inside
   * one millisecond, and the second is not a re-send of the first. So the content decides - position,
   * speed and the sensor payload - and only an exact match is skipped. One indexed lookup per batch,
   * and only while such rows exist.
   */
  private async withoutLegacyDuplicates(device: KnownDevice, records: IngestRecord[]): Promise<IngestRecord[]> {
    const legacy = await this.prisma.position.findMany({
      where: { deviceId: device.id, fingerprint: 'legacy', ts: { in: records.map((r) => r.timestamp) } },
      select: { ts: true, lat: true, lon: true, speedKmh: true, attributes: true },
    });
    if (legacy.length === 0) return records;
    const byTime = new Map(legacy.map((row) => [row.ts.getTime(), row]));
    return records.filter((record) => {
      const row = byTime.get(record.timestamp.getTime());
      if (!row) return true;
      return !sameContent(row, record);
    });
  }
}

/** True when a stored row and an incoming record describe the same moment of the same vehicle. */
function sameContent(
  row: { lat: number; lon: number; speedKmh: number; attributes: unknown },
  record: IngestRecord,
): boolean {
  if (row.lat.toFixed(6) !== record.latitude.toFixed(6)) return false;
  if (row.lon.toFixed(6) !== record.longitude.toFixed(6)) return false;
  if (row.speedKmh.toFixed(3) !== record.speedKmh.toFixed(3)) return false;
  const stored = canonicalAttributes((row.attributes ?? {}) as Record<string, AttributeValue>);
  return stored === canonicalAttributes(record.attributes);
}
