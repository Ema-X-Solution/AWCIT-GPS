import { assertDisposableDatabase, createTestPrisma } from './support/test-database';

/**
 * The second lock, tested on its own.
 *
 * These cases are the ways a suite ends up pointed at a database that is not its own: the application
 * database by a missing suffix, a remote server by a copied URL, another schema by a URL parameter.
 * The last case is the important one: the refusal has to happen before a client exists, because a
 * connection that opens first has already run a statement by the time anybody notices.
 */
describe('test database guard', () => {
  const good = 'postgresql://awcit:awcit@127.0.0.1:5433/awcit_test';

  it('accepts a disposable local test database', () => {
    expect(() => assertDisposableDatabase(good)).not.toThrow();
    expect(() => assertDisposableDatabase('postgres://awcit:awcit@localhost:5432/ingest_test')).not.toThrow();
  });

  it('refuses the application database', () => {
    expect(() => assertDisposableDatabase('postgresql://awcit:awcit@127.0.0.1:5433/awcit')).toThrow(/not a disposable test database/);
  });

  it('refuses a remote server', () => {
    expect(() => assertDisposableDatabase('postgresql://awcit:awcit@db.example.com:5432/awcit_test')).toThrow(/not a local PostgreSQL server/);
  });

  it('refuses a URL parameter that could move the suite to another schema', () => {
    expect(() => assertDisposableDatabase(`${good}?schema=production`)).toThrow(/URL parameter/);
  });

  it('refuses when there is no database at all', () => {
    expect(() => assertDisposableDatabase('')).toThrow(/no DATABASE_URL/);
    const previous = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      // The default argument reads the environment, so this is the case where nothing is configured.
      expect(() => assertDisposableDatabase()).toThrow(/no DATABASE_URL/);
    } finally {
      process.env.DATABASE_URL = previous;
    }
  });

  it('refuses before a client is created, so no connection is opened', () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://awcit:awcit@127.0.0.1:5433/awcit';
    let opened = 0;
    try {
      expect(() => createTestPrisma((() => { opened += 1; throw new Error('should not be called'); }) as never)).toThrow(
        /not a disposable test database/,
      );
      expect(opened).toBe(0);
    } finally {
      process.env.DATABASE_URL = previous;
    }
  });
});
