import { mapPrismaError } from '../common/prisma-errors';
import { PrismaService } from '../common/prisma.service';
import { CreateDeviceDto, UpdateDeviceDto } from './devices.dto';
import { Injectable } from '@nestjs/common';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  list() { return this.prisma.device.findMany({ orderBy: { createdAt: 'desc' }, include: { vehicle: { select: { id: true, name: true } } } }); }

  async create(dto: CreateDeviceDto) {
    try {
      return await this.prisma.device.create({ data: dto });
    } catch (error) {
      mapPrismaError(error, { unique: 'IMEI already registered' });
    }
  }

  async update(id: string, dto: UpdateDeviceDto) {
    const device = await this.prisma.device.update({ where: { id }, data: dto });
    if (dto.vehicleId !== undefined) {
      // Keep history rows pointing at the vehicle the device is on now.
      await this.prisma.$executeRaw`UPDATE positions SET vehicle_id = ${dto.vehicleId}::uuid WHERE device_id = ${id}::uuid AND vehicle_id IS NULL`;
    }
    return device;
  }

  async remove(id: string) { await this.prisma.device.delete({ where: { id } }); }
}
