import { forwardConfig } from '../src/forward/forward.config';
import { MAX_PAGE } from '../src/forward/traccar-positions-sql';

/**
 * The settings that decide which clock replay reads, and how much of it one query may return.
 *
 * These are configuration facts, not behaviour, but each one has already caused or nearly caused a
 * silent loss: a reader chosen by accident, a page size the reader silently shortens, an account
 * borrowed from the linker.
 */
const withEnv = (env: Record<string, string | undefined>, run: () => void): void => {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    run();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

describe('replay reader configuration', () => {
  it('reads the table unless the API is asked for by name', () => {
    withEnv({ REPLAY_READER: undefined, TRACCAR_REPLAY_DB_URL: 'postgresql://ro@h/db' }, () => {
      expect(forwardConfig().replay.reader).toBe('sql');
    });
    withEnv({ REPLAY_READER: 'api' }, () => {
      expect(forwardConfig().replay.reader).toBe('api');
    });
    // No fallback: with no positions account the reader stays sql and the service refuses to run it.
    withEnv({ REPLAY_READER: undefined, TRACCAR_REPLAY_DB_URL: undefined, TRACCAR_DB_URL: 'postgresql://dir@h/db' }, () => {
      const config = forwardConfig();
      expect(config.replay.reader).toBe('sql');
      expect(config.replay.dbUrl).toBe('');
      // The device directory keeps its own account; replay must never borrow it.
      expect(config.traccarDbUrl).toBe('postgresql://dir@h/db');
    });
  });

  it('never lets a configured page size exceed what the reader will return', () => {
    withEnv({ REPLAY_PAGE_SIZE: '50000' }, () => {
      expect(forwardConfig().replay.pageSize).toBe(MAX_PAGE);
    });
    withEnv({ REPLAY_PAGE_SIZE: '1000' }, () => {
      expect(forwardConfig().replay.pageSize).toBe(1000);
    });
    withEnv({ REPLAY_PAGE_SIZE: '0' }, () => {
      expect(forwardConfig().replay.pageSize).toBeGreaterThan(0);
    });
  });
});

/**
 * The four phase-B settings, which decide when a batch is written and what stops it growing.
 *
 * They are deployment settings on purpose: the right window depends on how many devices a deployment
 * carries and how fast its database answers, and a constant would have to be recompiled to find out.
 */
describe('coalescing settings', () => {
  it('defaults to a 100 ms window, 200 records, a 5 000-record queue and one flush at a time', () => {
    withEnv({
      FORWARD_COALESCE_WINDOW_MS: undefined, FORWARD_COALESCE_MAX_BATCH: undefined,
      FORWARD_COALESCE_MAX_QUEUE: undefined, FORWARD_COALESCE_MAX_CONCURRENT: undefined,
    }, () => {
      expect(forwardConfig().coalesce).toEqual({ windowMs: 100, maxBatch: 200, maxQueue: 5_000, maxConcurrent: 1 });
    });
  });

  it('reads each one from the environment', () => {
    withEnv({
      FORWARD_COALESCE_WINDOW_MS: '50', FORWARD_COALESCE_MAX_BATCH: '1000',
      FORWARD_COALESCE_MAX_QUEUE: '20000', FORWARD_COALESCE_MAX_CONCURRENT: '2',
    }, () => {
      expect(forwardConfig().coalesce).toEqual({ windowMs: 50, maxBatch: 1_000, maxQueue: 20_000, maxConcurrent: 2 });
    });
  });
});
