import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Tells the api (via Postgres LISTEN/NOTIFY) that a vehicle has new data. */
@Injectable()
export class Notifier {
  constructor(private readonly prisma: PrismaService) {}

  async vehicleUpdated(vehicleId: string): Promise<void> {
    await this.prisma.$executeRaw`SELECT pg_notify('vehicle_updated', ${vehicleId})`;
  }
}
