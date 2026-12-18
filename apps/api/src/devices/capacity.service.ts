import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { apiConfig } from '../config/api.config';
import { CapacityReading, capacityBand, readTraccarDeviceLimit } from './capacity.logic';

/**
 * The capacity reading the devices screen shows: devices this deployment holds, against the limit
 * the Traccar account actually enforces. The logic and its tests live in `capacity.logic.ts`; this
 * class only supplies the database count and the account's address.
 */
@Injectable()
export class CapacityService {
  private readonly log = new Logger(CapacityService.name);

  constructor(private readonly prisma: PrismaService) {}

  async read(): Promise<CapacityReading> {
    // Only the devices Traccar knows count against its allowance. Direct-protocol devices never reach
    // the account, and counting them made the screen read fuller than the account was.
    const [gateway, direct, unlinked] = await Promise.all([
      this.prisma.device.count({ where: { route: 'gateway' } }),
      this.prisma.device.count({ where: { route: 'direct' } }),
      this.prisma.device.count({ where: { vehicleId: null } }),
    ]);
    const used = gateway;
    const limit = await readTraccarDeviceLimit(
      { url: apiConfig.traccarUrl, token: apiConfig.traccarToken, accountId: apiConfig.traccarAccountId },
      fetch,
      3000,
      (message) => this.log.warn(message),
    );
    return { used, direct, unlinked, limit, band: capacityBand(used, limit) };
  }
}
