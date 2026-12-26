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
 * It has to be UTC. The pg driver adapter sends a JS `Date` as a timestamp without a zone, so the
 * session's zone decides what gets stored: on an Asia/Riyadh session every `Date` a suite writes
 * lands three hours in the past, and reading it back hides that. `createPrismaOptions()` opens every
 * session with `-c timezone=UTC`, and migration 0067 puts the database default there too for a
 * connection that is not this client (`psql`, a script).
 *
 * The platform's calendar is not carried by the session any more: every statement that needs it says
 * `AT TIME ZONE 'Asia/Riyadh'` itself, which is why a suite can assert UTC here and still measure
 * Riyadh's days.
 */
export async function assertUtcSession(prisma: PrismaClient): Promise<void> {
  const rows = (await prisma.$queryRaw`select current_setting('TimeZone') as zone`) as Array<{ zone: string }>;
  const zone = rows[0]?.zone;
  if (zone !== 'UTC') {
    throw new Error(
      `the database session runs in "${zone}", not UTC: this client was not built by createPrisma() ` +
        '(which opens every session with -c timezone=UTC), and the database default was not set by migration ' +
        '0067 either. The session has to stay on UTC - the driver sends a Date as a bare timestamp and the ' +
        'session zone decides how it is stored - and every day-scoped statement says AT TIME ZONE explicitly',
    );
  }
}
