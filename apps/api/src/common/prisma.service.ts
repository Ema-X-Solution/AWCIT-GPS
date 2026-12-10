import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createPrismaOptions, PrismaClient } from '@awcit/db';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Prisma 7 builds the client on a driver adapter, so the connection options come from the db package.
    super(createPrismaOptions());
  }
  async onModuleInit(): Promise<void> { await this.$connect(); }
  async onModuleDestroy(): Promise<void> { await this.$disconnect(); }
}
