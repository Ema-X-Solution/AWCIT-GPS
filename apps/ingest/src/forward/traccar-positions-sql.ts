import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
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
  private readonly log = new Logger(TraccarPositionsSql.name);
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
  async positions(deviceId: number, from: Date, to: Date): Promise<TraccarPositionJson[]> {
    const { rows } = await this.connection().query(POSITIONS_BY_SERVERTIME, [deviceId, from, to]);
    return rows.map(toPositionJson);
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

  warnIfMissing(): void {
    if (!this.config.replay.dbUrl) {
      this.log.warn(
        'Replay reader is sql but no Traccar database URL is set; replay will report every device as failed ' +
          'instead of silently reading by fixTime.',
      );
    }
  }
}

/**
 * Traccar stores its instants as `timestamp without time zone` in UTC. The cast makes the driver
 * return the same instant regardless of the process timezone, so a cursor never shifts by an offset.
 */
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
   ORDER BY servertime, id`;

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
    attributes: parseAttributes(row.attributes),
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

/** Traccar keeps attributes as a JSON string in this column; an unparseable one is not a position. */
function parseAttributes(v: unknown): Record<string, unknown> | undefined {
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
