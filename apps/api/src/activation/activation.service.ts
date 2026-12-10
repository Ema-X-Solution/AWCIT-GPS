import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { RenderValues, renderCommands } from './activation.render';

@Injectable()
export class ActivationService {
  constructor(private readonly prisma: PrismaService) {}

  manufacturers() {
    return this.prisma.deviceManufacturer.findMany({
      orderBy: [{ supported: 'desc' }, { fullName: 'asc' }],
      select: {
        id: true, slug: true, brand: true, model: true, fullName: true,
        protocolFamily: true, supported: true, _count: { select: { commands: true } },
      },
    });
  }

  apnPresets(country?: string) {
    return this.prisma.apnPreset.findMany({
      where: { active: true, ...(country ? { countryCode: country.toUpperCase() } : {}) },
      orderBy: [{ countryCode: 'asc' }, { operator: 'asc' }],
      select: { id: true, countryCode: true, operator: true, apnName: true, apnUsername: true },
    });
  }

  /** The commands for one manufacturer with the form values filled in, without saving anything. */
  async preview(input: { manufacturerId: string } & RenderValues) {
    const manufacturer = await this.manufacturer(input.manufacturerId);
    const templates = manufacturer.commands.map((c) => c.template);
    return {
      manufacturer: {
        id: manufacturer.id, fullName: manufacturer.fullName,
        protocolFamily: manufacturer.protocolFamily, supported: manufacturer.supported,
      },
      commands: renderCommands(templates, input),
    };
  }

  /** Records the تهيئة run. No SMS leaves the server: status stays "prepared" until a gateway is wired. */
  async configure(input: { deviceId: string; manufacturerId: string; apnPresetId?: string | null } & RenderValues) {
    const device = await this.prisma.device.findUnique({ where: { id: input.deviceId }, select: { id: true, imei: true } });
    if (!device) throw new NotFoundException('Device not found');
    const manufacturer = await this.manufacturer(input.manufacturerId);
    if (!manufacturer.supported) {
      throw new BadRequestException(`No ingest protocol for ${manufacturer.fullName} yet (${manufacturer.protocolFamily})`);
    }
    if (input.apnPresetId) {
      const preset = await this.prisma.apnPreset.findUnique({ where: { id: input.apnPresetId }, select: { id: true } });
      if (!preset) throw new NotFoundException('APN preset not found');
    }
    const commands = renderCommands(manufacturer.commands.map((c) => c.template), input);
    const row = await this.prisma.deviceActivation.create({
      data: {
        deviceId: device.id,
        manufacturerId: manufacturer.id,
        apnPresetId: input.apnPresetId ?? null,
        apnName: input.apnName,
        apnUsername: input.apnUsername,
        apnPassword: input.apnPassword,
        serverIp: input.serverIp,
        serverPort: input.serverPort,
        commands,
        status: 'prepared',
      },
      select: { id: true, status: true, createdAt: true },
    });
    return { ...row, device: { id: device.id, imei: device.imei }, commands };
  }

  private async manufacturer(id: string) {
    const row = await this.prisma.deviceManufacturer.findUnique({
      where: { id },
      select: {
        id: true, fullName: true, protocolFamily: true, supported: true,
        commands: { orderBy: { position: 'asc' }, select: { template: true } },
      },
    });
    if (!row) throw new NotFoundException('Manufacturer not found');
    return row;
  }
}
