import { Injectable } from '@nestjs/common';
import { NormalizedPosition, positionFingerprint } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';
import { KnownDevice } from './device-repo.service';

@Injectable()
export class PositionWriter {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores records; duplicates (same device and time) are ignored, so device resends are safe.
   *
   * Every row also carries the record's content fingerprint. Phase 1 of the identity change writes it
   * beside the old key; phase 2 moves it into the key, which is what lets two different records at one
   * instant both be stored.
   */
  async save(device: KnownDevice, records: NormalizedPosition[]): Promise<number> {
    const result = await this.prisma.position.createMany({
      skipDuplicates: true,
      data: records.map((p) => ({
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
        fingerprint: positionFingerprint({
          imei: device.imei,
          deviceTime: p.timestamp,
          fixTime: p.timestamp,
          latitude: p.latitude,
          longitude: p.longitude,
          speedKmh: p.speedKmh,
          attributes: p.attributes,
        }),
      })),
    });
    return result.count;
  }
}
