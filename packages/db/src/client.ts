import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

/**
 * Prisma 7 needs a driver adapter; the query engine no longer talks to the database itself. The
 * connection string comes from the environment, exactly as it did before.
 */
export function createPrismaOptions(): ConstructorParameters<typeof PrismaClient>[0] {
  // Keep timestamps consistent across hosts. Reports apply the requested local zone explicitly.
  return { adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c timezone=UTC' }) };
}

export function createPrisma(): PrismaClient {
  return new PrismaClient(createPrismaOptions());
}
