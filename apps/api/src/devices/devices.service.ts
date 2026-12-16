import { BadRequestException, Injectable } from '@nestjs/common';
import {
  identifierProblem,
  normalizeDeviceIdentifier,
} from '@awcit/core';
import { protocolForRegistration, resolveModel } from '@awcit/protocols';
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
   *
   * The protocol has to be one we accept, not merely one the catalog knows. Traccar decodes 269
   * protocols and the catalog lists all of them, but a protocol we have never switched on has no
   * published port and no agreed route, so a device registered against it would be a row that never
   * reports and nobody would find out until the customer called. Refusing it here is the only place
   * the refusal is cheap.
   */
  async create(dto: CreateDeviceDto) {
    const value = dto.imei.trim();
    const problem = identifierProblem(value);
    if (problem) throw new BadRequestException(`identifier ${problem}`);

    const protocol = dto.protocol ?? 'teltonika';
    const registration = protocolForRegistration(protocol);
    if (!registration.ok) {
      // Two different answers, because they need two different actions: a typo, or a protocol that
      // exists in the catalog and has not been switched on.
      throw new BadRequestException(
        registration.reason === 'unknown'
          ? `unknown protocol "${protocol}"`
          : `protocol "${protocol}" is catalogued but not enabled, so a device of it could never report`,
      );
    }
    const entry = registration.entry;
    const route = entry.defaultRoute;
    const type = entry.identifierType;
    const normalized = normalizeDeviceIdentifier(type, value);
    const modelId = await this.modelIdFor(protocol, dto.model);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const device = await tx.device.create({
          data: { imei: value, model: dto.model, modelId, protocol, route, vehicleId: dto.vehicleId },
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
    const data: { model?: string; enabled?: boolean; vehicleId?: string | null; modelId?: string | null } = { ...dto };
    if (dto.model !== undefined) {
      // The protocol of a device never changes here, so a model that belongs to another protocol is
      // a device registered against the wrong decoder. It is refused, not stored and hoped about.
      const device = await this.prisma.device.findUnique({ where: { id }, select: { protocol: true } });
      if (!device) throw new BadRequestException('device not found');
      data.modelId = await this.modelIdFor(device.protocol, dto.model);
    }
    const updated = await this.prisma.device.update({ where: { id }, data });
    if (dto.vehicleId !== undefined) {
      // Keep history rows pointing at the vehicle the device is on now.
      await this.prisma.$executeRaw`UPDATE positions SET vehicle_id = ${dto.vehicleId}::uuid WHERE device_id = ${id}::uuid AND vehicle_id IS NULL`;
    }
    return updated;
  }

  async remove(id: string) { return this.prisma.device.delete({ where: { id } }); }

  /**
   * The catalog row for a model the operator typed, or null when the catalog does not know it.
   *
   * The catalog knows a few models per family, not every variant ever shipped, so an unrecognised
   * string is stored as typed and the device still works. A model the catalog knows under a
   * *different* protocol is refused: that is the one case where the typo and the wrong protocol are
   * the same mistake, and it is invisible afterwards.
   */
  private async modelIdFor(protocol: string, model?: string): Promise<string | null> {
    const resolution = resolveModel(protocol, model);
    if (resolution.status === 'belongs-to-another-protocol') {
      throw new BadRequestException(`model "${model}" is a ${resolution.protocol} model, not a ${protocol} one`);
    }
    if (resolution.status !== 'known') return null;
    const row = await this.prisma.deviceModelCatalog.findUnique({
      where: {
        protocolId_manufacturer_model: {
          protocolId: protocol,
          manufacturer: resolution.model.manufacturer,
          model: resolution.model.model,
        },
      },
    });
    return row?.id ?? null;
  }
}
