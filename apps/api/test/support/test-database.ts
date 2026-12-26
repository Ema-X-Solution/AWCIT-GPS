import { PrismaClient, createPrisma } from '@awcit/db';

/**
 * A test that writes must prove where it is writing before it writes.
 *
 * `scripts/check-test-db.cjs` refuses to start a suite on anything but a disposable database, and
 * that is the first lock. This is the second one, and it sits on the write itself: every suite that
 * deletes or creates rows builds its client through `createTestPrisma()`, so a suite pointed at the
 * application's own database cannot reach a single query - including the cleanup in `afterAll`, which
 * runs whether or not the tests passed.
 *
 * The rule is the same one the loader enforces: localhost, a name ending in `_test`, and no URL
 * parameters (a parameter is how a suite ends up in another schema than the one it checked).
 */
export function assertDisposableDatabase(url: string | undefined = process.env.DATABASE_URL): void {
  if (!url) throw new Error('refusing to touch a database: no DATABASE_URL is set');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('refusing to touch a database: DATABASE_URL is not a URL');
  }
  const host = parsed.hostname;
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !local) {
    throw new Error(`refusing to touch a database: ${host} is not a local PostgreSQL server`);
  }
  if (parsed.search) {
    throw new Error('refusing to touch a database: a URL parameter could point at another schema');
  }
  if (!/_test$/.test(parsed.pathname)) {
    throw new Error(`refusing to touch a database: "${parsed.pathname.slice(1)}" is not a disposable test database`);
  }
}

/**
 * The Prisma client every writing suite uses.
 *
 * `factory` is injectable so a test can prove the refusal happens before a client is built: a real
 * connection that opens first and is refused later has already run a migration's worth of damage.
 */
export function createTestPrisma(factory: () => PrismaClient = createPrisma): PrismaClient {
  assertDisposableDatabase();
  return factory();
}

/**
 * The database session's timezone, asserted rather than assumed.
 *
 * Every day the api computes is measured with an explicit `AT TIME ZONE`, so a session's own zone
 * decides nothing the reports read. Two things still do depend on it: a `date` column compared with a
 * parameter cast with `::date`, and any future SQL that forgets the explicit zone. A suite that
 * quietly ran on UTC's days and then on Riyadh's is how a test that passed at 04:00 fails at 04:05
 * with the same code, so the zone the suites run in is stated once, here, and a database that
 * disagrees stops the suite with the reason instead of producing a count nobody can explain.
 *
 * Migration 0066 sets it on the database (`ALTER DATABASE ... SET timezone`), and CI runs the
 * migrations before any suite starts, so a fresh session inherits it.
 */
export async function assertPlatformZone(prisma: PrismaClient): Promise<void> {
  const rows = (await prisma.$queryRaw`select current_setting('TimeZone') as zone`) as Array<{ zone: string }>;
  const zone = rows[0]?.zone;
  if (zone !== 'Asia/Riyadh') {
    throw new Error(
      `the test database session runs in "${zone}", not Asia/Riyadh: run the migrations first ` +
        '(0066 sets the database timezone), or the day-scoped assertions below are measuring a different calendar',
    );
  }
}
