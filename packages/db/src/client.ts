import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

/**
 * Prisma 7 needs a driver adapter; the query engine no longer talks to the database itself. The
 * connection string comes from the environment, exactly as it did before.
 */
export function createPrismaOptions(): ConstructorParameters<typeof PrismaClient>[0] {
  // Every connection this process opens is on the platform's clock, and it is set here rather than
  // left to the server: `ALTER DATABASE ... SET timezone` (migration 0066) only reaches a session
  // that starts after it runs and only in the database it ran against, and this option used to pin
  // every session to UTC - which silently beat that setting. Pinning it at the connection is what
  // makes `now()::date`, `CURRENT_DATE` and a `::date` cast of a timestamptz mean Riyadh's day in
  // every process, in every environment, whatever the server's default happens to be.
  //
  // It also keeps the test suites on the same setting as the api: a suite builds its client through
  // this function, so what a test measures is what production does, not a special case.
  //
  // 0066 stays as the second layer, for a session opened by something that is not this client
  // (`psql`, a script, a future service).
  return { adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c timezone=Asia/Riyadh' }) };
}

export function createPrisma(): PrismaClient {
  return new PrismaClient(createPrismaOptions());
}
