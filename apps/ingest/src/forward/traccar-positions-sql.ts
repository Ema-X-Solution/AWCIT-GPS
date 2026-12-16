import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { ForwardConfig } from './forward.config';
import { TraccarPositionJson } from './traccar-payload';

/**
 * Traccar's stored positions, read from its own PostgreSQL by `servertime`.
 *
 * Why not the REST API: `/api/positions?deviceId&from&to` filters on `fixTime`. Traccar 6.18.1 builds
 * that query in `PositionUtil` from `fixtime` (the instant the device says it took the fix), not from
 * `servertime` (the instant Traccar committed the row). This job's progress is a `serverTime` cursor,
 * so the two clocks disagree in exactly the case recovery exists for:
 *
 *   a tracker that was offline uploads its buffer. Every row is committed now (`servertime = now`)
 *   but carries the old `fixtime`. The API answers a window around the cursor with nothing, because
 *   the fixes are older than the window; the cursor then walks past their `servertime` and no later
 *   pass can ever return them. The position is in Traccar and never in our database, with no receipt
 *   and no warning.
 *
 * Reading the table on `servertime` puts the reader on the cursor's clock, which is what makes the
 * cursor mean anything. Ordering is `(servertime, id)`, the same order the cursor moves in, so a chunk
 * boundary can be resumed without losing or re-reading a row.
 *
 * Read-only by construction: the connection sets `default_transaction_read_only`, and the account
 * needs only SELECT on `tc_positions`. Speed stays in knots, as Traccar stores it; the payload
 * conversion applies the same conversion the forwarded path uses.
 */
@Injectable()
export class TraccarPositionsSql implements OnApplicationShutdown {
  /**
   * This reader pages: `limit` and `after` are honoured, and a full page means "there may be more".
   * The replay and the sweep read the flag instead of assuming it, because a reader that ignores
   * `after` would be handed the same page forever.
   */
  readonly paginates = true;

  private readonly config: ForwardConfig;
  private pool?: Pool;

  constructor(config: ForwardConfig) {
    this.config = config;
  }

  private connection(): Pool {
    const url = this.config.replay.dbUrl;
    if (!url) {
      throw new Error(
        'REPLAY_READER=sql needs a Traccar database URL (TRACCAR_REPLAY_DB_URL, or TRACCAR_DB_URL). ' +
          "Without it the positions cannot be read by serverTime, and reading them by fixTime loses late uploads.",
      );
    }
    if (!this.pool) {
      this.pool = new Pool({ connectionString: url, max: 2, application_name: 'awcit-replay' });
      this.pool.on('connect', (client) => {
        client.query('SET default_transaction_read_only = on').catch(() => undefined);
      });
    }
    return this.pool;
  }

  /**
   * Positions Traccar committed for one device between two instants of its own clock.
   *
   * `from`/`to` are inclusive. A device Traccar does not know answers an empty list, which is the
   * truth about that device; an unreadable table throws, because "no rows" and "could not read" must
   * never be the same answer here - one of them advances the cursor.
   */
  async positions(
    deviceId: number,
    from: Date,
    to: Date,
    options: { limit?: number; after?: { serverTime: Date; id: number } } = {},
  ): Promise<TraccarPositionJson[]> {
    const limit = options.limit && options.limit > 0 ? Math.min(options.limit, MAX_PAGE) : MAX_PAGE;
    try {
      const after = options.after;
      const { rows } = after
        ? await this.connection().query(AFTER_POSITIONS_BY_SERVERTIME, [deviceId, from, to, after.serverTime, after.id, limit])
        : await this.connection().query(POSITIONS_BY_SERVERTIME, [deviceId, from, to, limit]);
      return rows.map(toPositionJson);
    } catch (err) {
      // "No rows" and "could not read" must never be the same answer here: one of them advances the
      // cursor. Every failure is thrown with its class so the run log says which account or which
      // connection is wrong, and the device keeps the cursor it had.
      throw new Error(`tc_positions unreadable (${classify(err)}): ${(err as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    const pool = this.pool;
    this.pool = undefined;
    if (pool) await pool.end().catch(() => undefined);
  }

  /** Only for the startup line: which clock this reader uses. */
  describe(): string {
    return 'Traccar tc_positions by serverTime';
  }
}

/**
 * Traccar stores its instants as `timestamp without time zone` in UTC. The cast makes the driver
 * return the same instant regardless of the process timezone, so a cursor never shifts by an offset.
 */
/**
 * One page of rows is the most a query may return, whatever the caller asks for.
 *
 * Exported because the service must use the same number: if it compared a page against a larger
 * configured size, a full page would look short and a chunk would be declared finished with rows
 * still unread.
 */
export const MAX_PAGE = 20_000;

const POSITIONS_BY_SERVERTIME = `
  SELECT id,
         deviceid,
         protocol,
         devicetime AT TIME ZONE 'UTC' AS devicetime,
         fixtime AT TIME ZONE 'UTC' AS fixtime,
         servertime AT TIME ZONE 'UTC' AS servertime,
         valid,
         latitude,
         longitude,
         altitude,
         speed,
         course,
         attributes
    FROM tc_positions
   WHERE deviceid = $1
     AND servertime >= $2
     AND servertime <= $3
   ORDER BY servertime, id
   LIMIT $4`;

/**
 * The same window, resumed after a row already read.
 *
 * `(servertime, id)` is compared as a row: a device can commit thousands of rows with one serverTime,
 * and a page boundary inside that instant must neither repeat a row nor skip one.
 */
const AFTER_POSITIONS_BY_SERVERTIME = `
  SELECT id,
         deviceid,
         protocol,
         devicetime AT TIME ZONE 'UTC' AS devicetime,
         fixtime AT TIME ZONE 'UTC' AS fixtime,
         servertime AT TIME ZONE 'UTC' AS servertime,
         valid,
         latitude,
         longitude,
         altitude,
         speed,
         course,
         attributes
    FROM tc_positions
   WHERE deviceid = $1
     AND servertime >= $2
     AND servertime <= $3
     AND (servertime, id) > ($4::timestamptz, $5::integer)
   ORDER BY servertime, id
   LIMIT $6`;

/** Which kind of failure this is, so the operator knows what to fix. */
function classify(err: unknown): string {
  const e = err as { code?: string; message?: string };
  const code = e?.code ?? '';
  if (code === '28P01' || code === '28000') return 'authentication';
  if (code === '42501' || code === '3D000') return 'permission';
  if (code === '42P01' || code === '42703') return 'schema';
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT' || code === 'EHOSTUNREACH') return 'connection';
  if (/timeout|terminat|refused|connect/i.test(e?.message ?? '')) return 'connection';
  return 'unknown';
}

/** One row of `tc_positions` as the shape the forward path already understands. */
function toPositionJson(row: Record<string, unknown>): TraccarPositionJson {
  return {
    id: typeof row.id === 'number' ? row.id : Number(row.id),
    deviceId: typeof row.deviceid === 'number' ? row.deviceid : Number(row.deviceid),
    protocol: typeof row.protocol === 'string' ? row.protocol : undefined,
    deviceTime: asIso(row.devicetime),
    fixTime: asIso(row.fixtime),
    serverTime: asIso(row.servertime),
    valid: row.valid === true,
    latitude: asNumber(row.latitude),
    longitude: asNumber(row.longitude),
    altitude: asNumber(row.altitude),
    speed: asNumber(row.speed),
    course: asNumber(row.course),
    ...attributeFields(row.attributes),
  };
}

const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

const asIso = (v: unknown): string | undefined => {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : undefined;
  if (typeof v === 'string') {
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
  }
  return undefined;
};

/**
 * Traccar keeps attributes as a JSON string in this column.
 *
 * A blob that does not parse is handed over as `rawAttributes`, not dropped: the record builder
 * refuses it with `bad-attributes` and the refusal is written to `replay_rejections`. Dropping the
 * blob here would store a clean-looking record with no ignition, no supply voltage and no satellite
 * count - the silent loss this reader exists to prevent.
 */
function attributeFields(v: unknown): { attributes?: Record<string, unknown>; rawAttributes?: string } {
  if (v === null || v === undefined) return {};
  if (typeof v === 'object') return { attributes: v as Record<string, unknown> };
  if (typeof v !== 'string' || v.trim() === '') return {};
  try {
    const parsed = JSON.parse(v);
    if (parsed && typeof parsed === 'object') return { attributes: parsed as Record<string, unknown> };
    return { rawAttributes: v };
  } catch {
    return { rawAttributes: v };
  }
}
