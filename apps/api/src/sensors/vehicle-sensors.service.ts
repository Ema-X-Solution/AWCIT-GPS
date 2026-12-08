import { Injectable, NotFoundException } from '@nestjs/common';
import { VehicleSensor } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { pageArgs, pageOf } from '../common/pagination';
import { CreateVehicleSensorDto, UpdateVehicleSensorDto, VehicleSensorsQuery } from './sensors.dto';

const DUPLICATE = 'يوجد جهاز استشعار بنفس الاسم على العربية';

@Injectable()
export class VehicleSensorsService {
  constructor(private readonly prisma: PrismaService) {}

  private view(s: VehicleSensor) {
    return {
      id: s.id,
      vehicleId: s.vehicleId,
      name: s.name,
      template: s.template,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  private async assertVehicle(vehicleId: string): Promise<void> {
    const vehicle = await this.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
    if (!vehicle) throw new NotFoundException('vehicle not found');
  }

  private async find(vehicleId: string, id: string): Promise<VehicleSensor> {
    const row = await this.prisma.vehicleSensor.findFirst({ where: { id, vehicleId } });
    if (!row) throw new NotFoundException('sensor not found');
    return row;
  }

  async list(vehicleId: string, query: VehicleSensorsQuery = {}) {
    await this.assertVehicle(vehicleId);
    const { page, pageSize, skip, take } = pageArgs(query);
    const search = query.q?.trim();
    const where = {
      vehicleId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { template: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const dir = query.dir ?? 'asc';
    const orderBy =
      query.sort === 'template' ? { template: dir } : query.sort === 'createdAt' ? { createdAt: dir } : { name: dir };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicleSensor.findMany({ where, orderBy, skip, take }),
      this.prisma.vehicleSensor.count({ where }),
    ]);
    return pageOf(rows.map((row) => this.view(row)), total, page, pageSize);
  }

  async create(vehicleId: string, dto: CreateVehicleSensorDto) {
    await this.assertVehicle(vehicleId);
    try {
      const row = await this.prisma.vehicleSensor.create({
        data: { vehicleId, name: dto.name.trim(), template: dto.template?.trim() || null },
      });
      return this.view(row);
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE });
    }
  }

  async update(vehicleId: string, id: string, dto: UpdateVehicleSensorDto) {
    await this.find(vehicleId, id);
    try {
      const row = await this.prisma.vehicleSensor.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.template !== undefined ? { template: dto.template?.trim() || null } : {}),
        },
      });
      return this.view(row);
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE });
    }
  }

  async remove(vehicleId: string, id: string): Promise<void> {
    await this.find(vehicleId, id);
    await this.prisma.vehicleSensor.delete({ where: { id } });
  }
}
