import { Injectable, NotFoundException } from '@nestjs/common';
import { readPowerState } from '@awcit/core';
import { Vehicle } from '@awcit/db';
import { apiConfig } from '../config/api.config';
import { PrismaService } from '../common/prisma.service';
import { vehicleStatus } from '../common/vehicle-status';

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  private view(v: Vehicle) {
    const attrs = (v.lastAttributes ?? {}) as Record<string, unknown>;
    return {
      id: v.id, name: v.name, plate: v.plate, type: v.type, speedLimitKmh: v.speedLimitKmh,
      lat: v.lastLat, lon: v.lastLon, speedKmh: v.lastSpeedKmh, heading: v.lastHeading,
      ignition: v.ignition, lastPositionAt: v.lastPositionAt,
      batteryPct: typeof attrs.batteryLevelPct === 'number' ? attrs.batteryLevelPct : null,
      power: readPowerState(attrs as Record<string, number | boolean | string>),
      address: v.lastAddress,
      status: vehicleStatus(v.lastPositionAt, v.lastSpeedKmh, v.ignition, apiConfig.offlineAfterSeconds),
      // Dialog tabs, so the edit form opens on what is stored.
      groupName: v.groupName, phone: v.phone,
      installDate: v.installDate, simActivatedAt: v.simActivatedAt, simExpiresAt: v.simExpiresAt,
      registrationNo: v.registrationNo, vin: v.vin, ownerName: v.ownerName,
      notes: v.notes, comment: v.comment,
      iconType: v.iconType, iconColorMoving: v.iconColorMoving, iconColorStopped: v.iconColorStopped,
      iconColorOffline: v.iconColorOffline, iconColorEngine: v.iconColorEngine, iconColorBlocked: v.iconColorBlocked,
      gpsCheck: v.gpsCheck, detectMoveBy: v.detectMoveBy, detectSpeedBy: v.detectSpeedBy,
      minMoveSpeedKmh: v.minMoveSpeedKmh, fuelIncreaseThreshold: v.fuelIncreaseThreshold,
      fuelTheftThreshold: v.fuelTheftThreshold,
      trailColor: v.trailColor, trailLength: v.trailLength,
    };
  }

  async list() {
    return (await this.prisma.vehicle.findMany({ orderBy: { name: 'asc' } })).map((v) => this.view(v));
  }

  async get(id: string) {
    const v = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!v) throw new NotFoundException();
    return { ...this.view(v), attributes: v.lastAttributes };
  }

  async create(data: { name: string; plate?: string; type?: string; speedLimitKmh?: number }) {
    return this.view(await this.prisma.vehicle.create({ data }));
  }

  async update(id: string, input: object) {
    await this.get(id);
    const data = { ...(input as Record<string, unknown>) };
    // Date columns arrive as ISO strings (or '' to clear) and Prisma wants Date or null.
    for (const key of ['installDate', 'simActivatedAt', 'simExpiresAt']) {
      if (key in data) data[key] = data[key] ? new Date(String(data[key])) : null;
    }
    return this.view(await this.prisma.vehicle.update({ where: { id }, data: data as never }));
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await this.prisma.vehicle.delete({ where: { id } });
  }
}
