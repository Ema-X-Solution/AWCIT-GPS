import { Client } from 'pg';
import { forwardConfig } from '../src/forward/forward.config';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';
import { toForwardRecord } from '../src/forward/traccar-payload';

/**
 * The real reader against a real PostgreSQL 16, with Traccar's own column types.
 *
 * Not a fake and not a stub: `TraccarPositionsSql` is constructed and queried exactly as the replay
 * job constructs it. It needs `TRACCAR_TEST_DB_URL` pointing at a database where the test may create
 * a `tc_positions` table (a scratch database, never Traccar's live one); it is skipped otherwise, so
 * CI without a database stays green and the run that matters says so out loud.
 *
 * What it pins down:
 *  - the window is `servertime`, so a row whose `fixtime` is ten days old but committed now is
 *    returned by a window around now - the defect this reader exists to fix;
 *  - ordering and paging on `(servertime, id)` cover every row exactly once, including a batch that
 *    shares one `servertime`;
 *  - chunk boundaries are inclusive, and two adjacent windows do not overlap or leave a hole;
 *  - the result is identical whatever the process timezone is (UTC, Africa/Cairo, Asia/Riyadh),
 *    because the column is `timestamp without time zone` in UTC and the query casts it;
 *  - an attributes blob that does not parse comes back as the raw string and the record builder
 *    refuses it, instead of storing a clean record with its content missing.
 */
const run = process.env.TRACCAR_TEST_DB_URL ? describe : describe.skip;
const TEST_URL = process.env.TRACCAR_TEST_DB_URL ?? '';

const T = (iso: string): Date => new Date(iso);

/** Traccar 6.18.1's `tc_positions`, with the column types the live server has. */
const CREATE = `
  DROP TABLE IF EXISTS tc_positions;
  CREATE TABLE tc_positions (
    id integer PRIMARY KEY,
    protocol character varying(128),
    deviceid integer NOT NULL,
    servertime timestamp(3) without time zone NOT NULL,
    devicetime timestamp(3) without time zone NOT NULL,
    fixtime timestamp(3) without time zone NOT NULL,
    valid boolean,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    altitude double precision,
    speed double precision,
    course double precision,
    address character varying(512),
    attributes character varying(4000),
    accuracy double precision,
    network character varying(4000),
    geofenceids character varying(4000)
  );`;

const reader = (): TraccarPositionsSql => {
  process.env.TRACCAR_REPLAY_DB_URL = TEST_URL;
  process.env.REPLAY_READER = 'sql';
  return new TraccarPositionsSql(forwardConfig());
};

run('TraccarPositionsSql against PostgreSQL 16', () => {
  let admin: Client;

  beforeAll(async () => {
    admin = new Client({ connectionString: TEST_URL });
    await admin.connect();
    await admin.query(CREATE);
    // 1: a fix ten days old, committed now (the late upload).
    // 2-4: three rows sharing one servertime, different ids (a batch at one instant).
    // 5: a row at the exact boundary of the window.
    // 6: a row whose attributes blob does not parse.
    await admin.query(
      `INSERT INTO tc_positions (id, protocol, deviceid, servertime, devicetime, fixtime, valid, latitude, longitude, altitude, speed, course, attributes) VALUES
       (1,'gt06',77,'2026-12-16 00:07:13.781','2026-12-06 00:00:00','2026-12-06 00:00:00',true, 24.7000, 46.5500, 10, 21.6, 45, '{"sat":9}'),
       (2,'gt06',77,'2026-12-16 00:08:00.000','2026-12-16 00:08:00','2026-12-16 00:08:00',true, 25.0000, 47.0000, 10, 22.0, 46, '{"sat":8}'),
       (3,'gt06',77,'2026-12-16 00:08:00.000','2026-12-16 00:08:00','2026-12-16 00:08:00',true, 25.0002, 47.0002, 10, 22.0, 47, '{"sat":8}'),
       (4,'gt06',77,'2026-12-16 00:08:00.000','2026-12-16 00:08:00','2026-12-16 00:08:00',true, 25.0004, 47.0004, 10, 22.0, 48, '{"sat":8}'),
       (5,'gt06',77,'2026-12-16 00:09:00.000','2026-12-16 00:09:00','2026-12-16 00:09:00',true, 25.1000, 47.1000, 10, 23.0, 49, '{"sat":7}'),
       (6,'gt06',77,'2026-12-16 00:10:00.000','2026-12-16 00:10:00','2026-12-16 00:10:00',true, 25.2000, 47.2000, 10, 24.0, 50, '{not json')`,
    );
    // A different device's rows must never appear.
    await admin.query(
      `INSERT INTO tc_positions (id, protocol, deviceid, servertime, devicetime, fixtime, valid, latitude, longitude, speed, course, attributes)
       VALUES (7,'gt06',88,'2026-12-16 00:08:00.000','2026-12-16 00:08:00','2026-12-16 00:08:00',true, 30.0, 50.0, 10, 0, '{}')`,
    );
  });

  afterAll(async () => {
    await admin?.query('DROP TABLE IF EXISTS tc_positions');
    await admin?.end();
  });

  it('reads by servertime, so a ten-day-old fix committed now is inside a window around now', async () => {
    const sql = reader();
    const rows = await sql.positions(77, T('2026-12-16T00:00:00Z'), T('2026-12-16T00:08:30Z'));
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    // The row's own fixTime is ten days behind the window it was found in - the point of the reader.
    expect(rows[0].fixTime).toBe('2026-12-06T00:00:00.000Z');
    expect(rows[0].serverTime).toBe('2026-12-16T00:07:13.781Z');
    // Speed stays in knots, as Traccar stores it; the payload conversion is the forward path's.
    expect(rows[0].speed).toBeCloseTo(21.6, 5);
    await sql.onApplicationShutdown();
  });

  it('pages a one-instant batch on (servertime, id) without repeating or skipping a row', async () => {
    const sql = reader();
    const from = T('2026-12-16T00:08:00Z');
    const to = T('2026-12-16T00:08:00Z');
    const first = await sql.positions(77, from, to, { limit: 2 });
    expect(first.map((r) => r.id)).toEqual([2, 3]);
    const last = first[first.length - 1];
    const second = await sql.positions(77, from, to, {
      limit: 2,
      after: { serverTime: new Date(last.serverTime as string), id: last.id as number },
    });
    expect(second.map((r) => r.id)).toEqual([4]);
    const seen = [...first, ...second].map((r) => r.id);
    expect(new Set(seen).size).toBe(seen.length);
    await sql.onApplicationShutdown();
  });

  it('includes both chunk boundaries, and adjacent windows neither overlap nor leave a hole', async () => {
    const sql = reader();
    const left = await sql.positions(77, T('2026-12-16T00:07:13.781Z'), T('2026-12-16T00:08:00Z'));
    const right = await sql.positions(77, T('2026-12-16T00:08:00Z'), T('2026-12-16T00:09:00Z'));
    expect(left.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    // 2, 3 and 4 sit exactly on the shared boundary and are read by both windows on purpose: the
    // replay cursor skips what it already read, so a shared edge is safe; a missing edge is not.
    expect(right.map((r) => r.id)).toEqual([2, 3, 4, 5]);
    await sql.onApplicationShutdown();
  });

  it('returns the same rows whatever the process timezone is', async () => {
    const results: Array<{ tz: string; ids: number[]; serverTimes: Array<string | undefined> }> = [];
    for (const tz of ['UTC', 'Africa/Cairo', 'Asia/Riyadh']) {
      process.env.TZ = tz;
      const sql = reader();
      const rows = await sql.positions(77, T('2026-12-16T00:00:00Z'), T('2026-12-16T00:08:30Z'));
      results.push({ tz, ids: rows.map((r) => r.id as number), serverTimes: rows.map((r) => r.serverTime) });
      await sql.onApplicationShutdown();
    }
    delete process.env.TZ;
    expect(results[1]).toEqual({ ...results[0], tz: 'Africa/Cairo' });
    expect(results[2]).toEqual({ ...results[0], tz: 'Asia/Riyadh' });
  });

  it('refuses a row whose attributes do not parse instead of storing it half-read', async () => {
    const sql = reader();
    const rows = await sql.positions(77, T('2026-12-16T00:10:00Z'), T('2026-12-16T00:10:00Z'));
    expect(rows.map((r) => r.id)).toEqual([6]);
    // The raw blob is handed over, not dropped.
    expect(rows[0].attributes).toBeUndefined();
    expect(typeof rows[0].rawAttributes).toBe('string');
    const record = toForwardRecord(rows[0], undefined, '869000000000901');
    expect(record).toBe('bad-attributes');
    await sql.onApplicationShutdown();
  });

  it('throws, rather than answering an empty list, when the database cannot be reached', async () => {
    const previous = process.env.TRACCAR_REPLAY_DB_URL;
    // A closed port: the reader must not answer "no positions" for a database it never reached.
    const target = new URL(TEST_URL);
    target.port = '6599';
    process.env.TRACCAR_REPLAY_DB_URL = target.toString();
    const sql = new TraccarPositionsSql(forwardConfig());
    await expect(sql.positions(77, T('2026-12-16T00:00:00Z'), T('2026-12-16T00:08:30Z'))).rejects.toThrow(
      /tc_positions unreadable \(connection\)/,
    );
    await sql.onApplicationShutdown();
    process.env.TRACCAR_REPLAY_DB_URL = previous;
  });

  it('throws when the table it needs is not there', async () => {
    const previous = process.env.TRACCAR_REPLAY_DB_URL;
    const target = new URL(TEST_URL);
    target.pathname = '/traccar_empty_test';
    const creator = new Client({ connectionString: TEST_URL });
    await creator.connect();
    await creator.query('DROP DATABASE IF EXISTS traccar_empty_test');
    await creator.query('CREATE DATABASE traccar_empty_test');
    await creator.end();
    process.env.TRACCAR_REPLAY_DB_URL = target.toString();
    const sql = new TraccarPositionsSql(forwardConfig());
    await expect(sql.positions(77, T('2026-12-16T00:00:00Z'), T('2026-12-16T00:08:30Z'))).rejects.toThrow(
      /tc_positions unreadable \(schema\)/,
    );
    await sql.onApplicationShutdown();
    process.env.TRACCAR_REPLAY_DB_URL = previous;
  });

  it('refuses to run without a positions account instead of reading the other clock', async () => {
    const previous = process.env.TRACCAR_REPLAY_DB_URL;
    delete process.env.TRACCAR_REPLAY_DB_URL;
    const sql = new TraccarPositionsSql(forwardConfig());
    await expect(sql.positions(77, T('2026-12-16T00:00:00Z'), T('2026-12-16T00:08:30Z'))).rejects.toThrow(
      /REPLAY_READER=sql needs a Traccar database URL/,
    );
    await sql.onApplicationShutdown();
    process.env.TRACCAR_REPLAY_DB_URL = previous;
  });
});
