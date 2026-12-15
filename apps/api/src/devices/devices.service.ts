import { BadRequestException, Injectable } from '@nestjs/common';
import {
  identifierProblem,
  inferIdentifierType,
  normalizeDeviceIdentifier,
} from '@awcit/core';
import { defaultRouteFor, protocolById } from '@awcit/protocols';
import { mapPrismaError } from '../common/prisma-errors';
import { PrismaService } from '../common/prisma.service';
import { CreateDeviceDto, UpdateDeviceDto } from './devices.dto';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  list() { return this.prisma.device.findMany({ orderBy: { createdAt: 'desc' }, include: { vehicle: { select: { id: true, name: true } } } }); }

  /**
   * Registers a device and the identifier it answers to, in one transaction.
   *
   * The route is not the caller's to choose: it follows from the protocol, through the registry, so a
   * GT06 is created as a gateway device and a Teltonika as a direct one. The identifier row is what
   * the ingest looks a device up by, so a device without one could never report; writing both here
   * means there is no window where a device exists and cannot be found.
   */
  async create(dto: CreateDeviceDto) {
    const value = dto.imei.trim();
    const problem = identifierProblem(value);
    if (problem) throw new BadRequestException(`identifier ${problem}`);

    const protocol = dto.protocol ?? 'teltonika';
    let route: string;
    try {
      route = defaultRouteFor(protocol);
    } catch {
      // An unknown protocol would have no route and no listener: refusing it is the only honest answer.
      throw new BadRequestException(`unknown protocol "${protocol}"`);
    }
    const entry = protocolById(protocol);
    const type = entry?.identifierType ?? inferIdentifierType(value);
    const normalized = normalizeDeviceIdentifier(type, value);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const device = await tx.device.create({
          data: { imei: value, model: dto.model, protocol, route, vehicleId: dto.vehicleId },
        });
        await tx.deviceIdentifier.create({
          data: { deviceId: device.id, type, value, normalized, isPrimary: true },
        });
        return device;
      });
    } catch (error) {
      mapPrismaError(error, { unique: 'Identifier already registered' });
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
