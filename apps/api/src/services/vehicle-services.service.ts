import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleService } from '@awcit/db';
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

/** Text fields: trimmed, with an empty string stored as null. */
function text(value: string | null | undefined): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

/** A decimal column as the number the dialog shows. */
function num(value: Prisma.Decimal | null): number | null {
  return value === null ? null : Number(value);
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
      expiryType: s.expiryType,
      period: s.period,
      lastServiceAt: s.lastServiceAt,
      departureEventCapture: s.departureEventCapture,
      renewAfterExpiry: s.renewAfterExpiry,
      allowExpiredValue: s.allowExpiredValue,
      // Snapshots taken when the service was added, never edited afterwards.
      currentOdometer: num(s.currentOdometer),
      currentEngineHours: num(s.currentEngineHours),
      description: s.description,
      email: s.email,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  private async assertVehicle(vehicleId: string) {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, lastAttributes: true },
    });
    if (!vehicle) throw new NotFoundException('vehicle not found');
    return vehicle;
  }

  private async find(vehicleId: string, id: string): Promise<VehicleService> {
    const row = await this.prisma.vehicleService.findFirst({ where: { id, vehicleId } });
    if (!row) throw new NotFoundException('service not found');
    return row;
  }

  /** The odometer (km) and engine hours the vehicle reports right now, for the snapshot. */
  private snapshot(attributes: Prisma.JsonValue | null) {
    const attrs = (attributes ?? {}) as Record<string, unknown>;
    const odometerM = attrs.totalOdometerM;
    const engineHours = attrs.engineHours;
    return {
      currentOdometer: typeof odometerM === 'number' ? new Prisma.Decimal(odometerM / 1000).toDecimalPlaces(2) : null,
      currentEngineHours: typeof engineHours === 'number' ? new Prisma.Decimal(engineHours).toDecimalPlaces(4) : null,
    };
  }

  async list(vehicleId: string, query: VehicleServicesQuery = {}) {
    await this.assertVehicle(vehicleId);
    const { page, pageSize, skip, take } = pageArgs(query);
    const search = query.q?.trim();
    const where = {
      vehicleId,
      ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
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
    const vehicle = await this.assertVehicle(vehicleId);
    const row = await this.prisma.vehicleService.create({
      data: {
        vehicleId,
        name: dto.name.trim(),
        expiresAt: toDate(dto.expiresAt),
        expiryType: dto.expiryType ?? 'odometer',
        period: text(dto.period),
        lastServiceAt: text(dto.lastServiceAt),
        departureEventCapture: text(dto.departureEventCapture),
        renewAfterExpiry: dto.renewAfterExpiry ?? false,
        allowExpiredValue: dto.allowExpiredValue ?? false,
        description: text(dto.description),
        email: text(dto.email),
        ...this.snapshot(vehicle.lastAttributes),
      },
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
        ...(dto.expiryType !== undefined ? { expiryType: dto.expiryType } : {}),
        ...(dto.period !== undefined ? { period: text(dto.period) } : {}),
        ...(dto.lastServiceAt !== undefined ? { lastServiceAt: text(dto.lastServiceAt) } : {}),
        ...(dto.departureEventCapture !== undefined ? { departureEventCapture: text(dto.departureEventCapture) } : {}),
        ...(dto.renewAfterExpiry !== undefined ? { renewAfterExpiry: dto.renewAfterExpiry } : {}),
        ...(dto.allowExpiredValue !== undefined ? { allowExpiredValue: dto.allowExpiredValue } : {}),
        ...(dto.description !== undefined ? { description: text(dto.description) } : {}),
        ...(dto.email !== undefined ? { email: text(dto.email) } : {}),
      },
    });
    return this.view(row);
  }

  async remove(vehicleId: string, id: string): Promise<void> {
    await this.find(vehicleId, id);
    await this.prisma.vehicleService.delete({ where: { id } });
  }
}
