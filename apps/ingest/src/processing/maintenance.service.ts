import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { dropExpiredData, ensurePartitions } from '@awcit/db';
import { ingestConfig } from '../config/ingest.config';
import { PrismaService } from '../persistence/prisma.service';

const SIX_HOURS = 6 * 60 * 60 * 1000;

/** Keeps monthly partitions ahead of time and deletes data past retention. */
@Injectable()
export class Maintenance implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(Maintenance.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.run();
    this.timer = setInterval(() => void this.run(), SIX_HOURS);
  }

  onModuleDestroy(): void { clearInterval(this.timer); }

  private async run(): Promise<void> {
    try {
      await ensurePartitions(this.prisma, 2);
      await dropExpiredData(
        this.prisma,
        ingestConfig.retentionMonths,
        ingestConfig.rawPacketRetentionDays,
        ingestConfig.lateArrivalGraceDays,
      );
      // Dead letters are diagnostics like raw packets, on the same retention: long enough to
      // answer "where did that data go", not a second copy of the fleet's history.
      const cutoff = new Date(Date.now() - ingestConfig.rawPacketRetentionDays * 86_400_000);
      await this.prisma.ingestDeadLetter.deleteMany({ where: { receivedAt: { lt: cutoff } } });
    } catch (err) {
      this.log.error(`Maintenance failed: ${(err as Error).message}`);
    }
  }
}
