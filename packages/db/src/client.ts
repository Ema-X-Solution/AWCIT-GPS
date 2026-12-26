import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

/**
 * Prisma 7 needs a driver adapter; the query engine no longer talks to the database itself. The
 * connection string comes from the environment, exactly as it did before.
 */
export function createPrismaOptions(): ConstructorParameters<typeof PrismaClient>[0] {
  // Every connection this process opens is on UTC, and that is not a preference: it is what keeps a
  // JS `Date` intact on its way into the database.
  //
  // The pg driver adapter sends a `Date` as a timestamp *without* a zone (`2026-12-01 07:00:00`), and
  // PostgreSQL reads a bare timestamp in the session's zone. On a session three hours ahead of UTC a
  // value written as 07:00Z lands as 04:00Z, and reading it back converts the same three hours again,
  // so the process never sees its own mistake while every row in the table is wrong. Measured, not
  // assumed: the same insert on `-c timezone=UTC` stores 07:00Z and on `-c timezone=Asia/Riyadh`
  // stores 04:00Z.
  //
  // So the session stays on UTC and the platform's calendar is applied where it is meant, explicitly,
  // in the SQL that needs it (`AT TIME ZONE 'Asia/Riyadh'`). Nothing may rely on the session's zone:
  // that dependency is what this pin used to hide.
  return { adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c timezone=UTC' }) };
}

export function createPrisma(): PrismaClient {
  return new PrismaClient(createPrismaOptions());
}
