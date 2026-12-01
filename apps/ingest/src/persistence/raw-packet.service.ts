import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Keeps raw packets for diagnostics only. Old ones are purged by the maintenance job. */
@Injectable()
export class RawPackets {
  constructor(private readonly prisma: PrismaService) {}

  async store(imei: string | null, hex: string): Promise<void> {
    await this.prisma.rawPacket.create({ data: { imei, hex } });
  }
}
