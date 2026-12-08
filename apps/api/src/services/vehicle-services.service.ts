import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { VehicleService } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { pageArgs, pageOf } from '../common/pagination';
import { CreateVehicleServiceDto, UpdateVehicleServiceDto, VehicleServicesQuery } from './services.dto';

/** Midnight UTC of today, which is what a date column is compared against. */
function today(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** "YYYY-MM-DD" (or an ISO date) to a Date, or null for an empty value. */
function toDate(value: string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  if (isNaN(date.getTime())) throw new BadRequestException('expiresAt must be a date');
  return date;
}

@Injectable()
export class VehicleServicesService {
  constructor(private readonly prisma: PrismaService) {}

  private view(s: VehicleService) {
    return {
      id: s.id,
      vehicleId: s.vehicleId,
      name: s.name,
      expiresAt: s.expiresAt,
      expired: !!s.expiresAt && s.expiresAt.getTime() <= today().getTime(),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  private async assertVehicle(vehicleId: string): Promise<void> {
    const vehicle = await this.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
    if (!vehicle) throw new NotFoundException('vehicle not found');
  }

  private async find(vehicleId: string, id: string): Promise<VehicleService> {
    const row = await this.prisma.vehicleService.findFirst({ where: { id, vehicleId } });
    if (!row) throw new NotFoundException('service not found');
    return row;
  }

  async list(vehicleId: string, query: VehicleServicesQuery = {}) {
    await this.assertVehicle(vehicleId);
    const { page, pageSize, skip, take } = pageArgs(query);
    const text = query.q?.trim();
    const where = {
      vehicleId,
      ...(text ? { name: { contains: text, mode: 'insensitive' as const } } : {}),
    };
    const dir = query.dir ?? 'asc';
    const orderBy =
      query.sort === 'expiresAt' ? { expiresAt: { sort: dir, nulls: 'last' as const } }
        : query.sort === 'createdAt' ? { createdAt: dir }
          : { name: dir };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicleService.findMany({ where, orderBy, skip, take }),
      this.prisma.vehicleService.count({ where }),
    ]);
    return pageOf(rows.map((row) => this.view(row)), total, page, pageSize);
  }

  async create(vehicleId: string, dto: CreateVehicleServiceDto) {
    await this.assertVehicle(vehicleId);
    const row = await this.prisma.vehicleService.create({
      data: { vehicleId, name: dto.name.trim(), expiresAt: toDate(dto.expiresAt) },
    });
    return this.view(row);
  }

  async update(vehicleId: string, id: string, dto: UpdateVehicleServiceDto) {
    await this.find(vehicleId, id);
    const row = await this.prisma.vehicleService.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.expiresAt !== undefined ? { expiresAt: toDate(dto.expiresAt) } : {}),
      },
    });
    return this.view(row);
  }

  async remove(vehicleId: string, id: string): Promise<void> {
    await this.find(vehicleId, id);
    await this.prisma.vehicleService.delete({ where: { id } });
  }
}
