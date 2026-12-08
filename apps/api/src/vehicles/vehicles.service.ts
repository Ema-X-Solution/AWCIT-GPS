import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { readPowerState } from '@awcit/core';
import { Vehicle } from '@awcit/db';
import { apiConfig } from '../config/api.config';
import { PrismaService } from '../common/prisma.service';
import { vehicleStatus } from '../common/vehicle-status';
import { buildVehicleOrder, buildVehicleWhere } from './vehicles.filter';
import { ListVehiclesQuery } from './vehicles.query';

/** A vehicle row plus the groups it belongs to, when the query asked for them. */
type VehicleRow = Vehicle & { groups?: { group: { id: string; name: string } }[] };

/** Groups travel with the row so the list can group and label without a second call. */
const GROUPS_INCLUDE = { groups: { select: { group: { select: { id: true, name: true } } } } };

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  private view(v: VehicleRow) {
    const attrs = (v.lastAttributes ?? {}) as Record<string, unknown>;
    return {
      id: v.id, name: v.name, plate: v.plate, type: v.type, speedLimitKmh: v.speedLimitKmh,
      lat: v.lastLat, lon: v.lastLon, speedKmh: v.lastSpeedKmh, heading: v.lastHeading,
      ignition: v.ignition, lastPositionAt: v.lastPositionAt,
      batteryPct: typeof attrs.batteryLevelPct === 'number' ? attrs.batteryLevelPct : null,
      power: readPowerState(attrs as Record<string, number | boolean | string>),
      address: v.lastAddress,
      status: vehicleStatus(v.lastPositionAt, v.lastSpeedKmh, v.ignition, apiConfig.offlineAfterSeconds),
      // Groups the vehicle is in: [{ id, name }].
      groups: (v.groups ?? []).map((row) => row.group),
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

  /**
   * The vehicle list. Without page/pageSize it returns the plain array the map and
   * the live list read today; with either one it returns { items, total, page, ... }.
   */
  async list(query: ListVehiclesQuery = {}) {
    const { lastContactMinutesFrom: from, lastContactMinutesTo: to } = query;
    if (from !== undefined && to !== undefined && from > to) {
      throw new BadRequestException('lastContactMinutesFrom must not be greater than lastContactMinutesTo');
    }
    const where = buildVehicleWhere(query, { now: new Date(), offlineAfterSeconds: apiConfig.offlineAfterSeconds });
    const orderBy = buildVehicleOrder(query.sort, query.order);

    if (query.page === undefined && query.pageSize === undefined) {
      const rows = await this.prisma.vehicle.findMany({ where, orderBy, include: GROUPS_INCLUDE });
      return rows.map((v) => this.view(v));
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicle.findMany({ where, orderBy, include: GROUPS_INCLUDE, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.vehicle.count({ where }),
    ]);
    return { items: rows.map((v) => this.view(v)), total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async get(id: string) {
    const v = await this.prisma.vehicle.findUnique({ where: { id }, include: GROUPS_INCLUDE });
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
    return this.view(await this.prisma.vehicle.update({ where: { id }, data: data as never, include: GROUPS_INCLUDE }));
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await this.prisma.vehicle.delete({ where: { id } });
  }
}
