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
 * The zone is set where the connection is made - `createPrismaOptions()` opens every session with
 * `-c timezone=Asia/Riyadh` - so a client built by `createPrisma()` is on the platform's clock
 * whatever the server's default is. This asserts it, because the failure it guards against is
 * silent: a suite that ran on UTC's days and then Riyadh's is how the same code passed at 04:00 and
 * failed at 04:05, and a count nobody can explain is worse than a stopped suite.
 *
 * It also catches the other direction: a client built some other way (a bare `new PrismaClient()`, a
 * script, a future service) does not get that option, and migration 0066's
 * `ALTER DATABASE ... SET timezone` is the layer that covers it.
 */
export async function assertPlatformZone(prisma: PrismaClient): Promise<void> {
  const rows = (await prisma.$queryRaw`select current_setting('TimeZone') as zone`) as Array<{ zone: string }>;
  const zone = rows[0]?.zone;
  if (zone !== 'Asia/Riyadh') {
    throw new Error(
      `the database session runs in "${zone}", not Asia/Riyadh: this client was not built by ` +
        'createPrisma() (which opens every session with -c timezone=Asia/Riyadh), and the database default ' +
        'was not set by migration 0066 either - so the day-scoped assertions below would be measuring another calendar',
    );
  }
}
