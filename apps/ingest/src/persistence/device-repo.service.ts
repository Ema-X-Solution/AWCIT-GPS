import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

export interface KnownDevice { id: string; imei: string; vehicleId: string | null; enabled: boolean }

@Injectable()
export class DeviceRepo {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the registered device for this IMEI, or null (unregistered devices are rejected). */
  async findByImei(imei: string): Promise<KnownDevice | null> {
    const d = await this.prisma.device.findUnique({ where: { imei }, select: { id: true, imei: true, vehicleId: true, enabled: true } });
    return d;
  }

  async touch(deviceId: string): Promise<void> {
    await this.prisma.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
  }
}
