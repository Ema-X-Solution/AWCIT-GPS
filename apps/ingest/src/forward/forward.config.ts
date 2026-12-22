/**
 * Settings for the Traccar forward path: the HTTP endpoint the forwarder posts decoded positions
 * to, and the replay job that reads Traccar's own storage for anything the endpoint never received.
 *
 * Every setting has a safe default for a single server where Traccar runs next to this process. The
 * endpoint stays off until a secret is configured, so a deployment that has not set one up yet does
 * not open a listening socket.
 */

export interface ForwardConfig {
  /** Shared secret the forwarder sends in `x-awcit-forward-secret`. Empty means the endpoint is off. */
  secret: string;
  /**
   * Loopback by default: Traccar runs on the same host and is the only client. Publishing this port
   * would let anyone who learns the secret write positions, so it is not exposed.
   */
  host: string;
  port: number;
  /** One forwarded record is a few hundred bytes; anything far larger is not a position. */
  maxBodyBytes: number;
  /** How often devices registered without a Traccar id are linked to one. */
  linkIntervalMs: number;
  /**
   * Whether the linker runs at all. Its own switch, separate from replay: registering a device in
   * Traccar and reading Traccar's stored positions back are two different acts, and either one must
   * be startable and stoppable on its own. Off unless `LINKING_ENABLED=1`.
   */
  linking: { enabled: boolean };
  /**
   * Traccar's own PostgreSQL, read-only, used only to map an IMEI to Traccar's device id. Its REST
   * device list is broken on 6.18.1 with a service-account token, so this is the reliable path.
   */
  traccarDbUrl: string;
  /**
   * The device allowance configured on the ingest account in Traccar, or 0 when unknown.
   *
   * Traccar reports "write access denied" both for a missing permission and for an account that has
   * used up its allowance, so the allowance has to be known here to tell a full account from a broken
   * one. It is a number the operator already set on the account, not a secret.
   */
  traccarDeviceLimit: number;
  /**
   * The Traccar group a device this process registers is placed in, or 0 for none.
   *
   * The commands account is granted the group, not one device at a time, so a device registered here
   * is reachable by the commands screen the moment it exists, and the grant survives the fleet
   * growing. 0 keeps the previous behaviour: the device is created ungrouped.
   */
  traccarDeviceGroupId: number;
  /**
   * How the forward path groups requests before writing them (phase B).
   *
   * `windowMs` and `maxBatch` are the two conditions the coalescer flushes on; `maxQueue` and
   * `maxConcurrent` are the ceilings that keep a slow database from turning into a memory or
   * connection problem. All four are deployment settings rather than constants, because the right
   * window depends on how many devices a deployment carries and on how fast its database answers.
   */
  coalesce: {
    windowMs: number;
    maxBatch: number;
    maxQueue: number;
    maxConcurrent: number;
  };
  /**
   * A maintenance run (the backfill command) must not take the ports the live service owns, and must
   * not fire the scheduled workers while it works. Set from MAINTENANCE=1.
   */
  maintenance: boolean;
  /**
   * Whether a record whose protocol Traccar reports differs from the protocol the device was
   * registered as is refused. Off unless `PROTOCOL_ENFORCEMENT=1`, exactly like `ROUTE_ENFORCEMENT`:
   * with the flag off the record is stored and counted, so the rule can be run against the real
   * fleet before it is allowed to drop anything.
   */
  protocolEnforcement: boolean;
  replay: {
    enabled: boolean;
    /**
     * Which clock the positions are read by, and therefore which source is read.
     *
     * `sql` reads `tc_positions` by `serverTime`, the clock the cursor moves in.
     * `api` reads `/api/positions`, which Traccar filters by `fixTime`; it is kept for a deployment
     * that has no read-only database account, and it cannot recover a fix whose `fixTime` is older
     * than the window the cursor is standing in.
     */
    reader: 'sql' | 'api';
    /** Traccar's own PostgreSQL, read-only, for the positions reader. Only TRACCAR_REPLAY_DB_URL. */
    dbUrl: string;
    /** Positions read per query. Bounds the memory one chunk can cost. */
    pageSize: number;
    /** Traccar's own API, bound to loopback. */
    url: string;
    /** Service-account token (`web.serviceAccountToken` in Traccar's configuration). */
    token: string;
    intervalMs: number;
    /**
     * How far back a device with no recorded progress starts. This is the recoverable history bound
     * and must match Traccar's retention: anything older is already gone from its buffer.
     */
    retentionMs: number;
    /**
     * Recovery is read in chunks of this size rather than one window, so an outage longer than the
     * retention is walked through in bounded steps instead of being silently cut to one lookback.
     */
    chunkMs: number;
    /** Re-reads a little of what the previous run already saw, so clock skew cannot open a gap. */
    overlapMs: number;
    /** Upper bound on positions handled in one run, so a first run on a long window cannot stall. */
    maxPositions: number;
    /**
     * The receipt sweep, which runs behind the cursor after every periodic pass. Traccar commits
     * positions in its own order, so a row with an earlier serverTime can appear after the cursor has
     * walked past that instant. The sweep re-reads this much history and submits only the rows with no
     * receipt: a receipt is the proof that we stored it, so a row without one is not assumed lost, it
     * is proven missing.
     */
    sweep: {
      enabled: boolean;
      lookbackMs: number;
      /**
       * How far back a reconciliation pass looks for rows that arrived behind the cursor - a device
       * that uploads its buffer after the cursor has already walked past it. Wider than the sweep's
       * lookback on purpose: the sweep only re-reads the recent edge, and a row committed hours behind
       * it would otherwise have no way back in.
       */
      reconcileMs: number;
      /** How often one device is reconciled. In memory: a restart simply reconciles again. */
      reconcileEveryMs: number;
      /** How long a row may legitimately have no receipt yet: it is in flight, not late. */
      graceMs: number;
      maxPerDevice: number;
    };
  };
}

import { MAX_PAGE } from './traccar-positions-sql';

const read = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  const v = env[name];
  return v && v.trim() !== '' ? v.trim() : undefined;
};

const readInt = (env: NodeJS.ProcessEnv, name: string, fallback: number): number => {
  const v = read(env, name);
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function forwardConfig(env: NodeJS.ProcessEnv = process.env): ForwardConfig {
  const token = read(env, 'TRACCAR_TOKEN') ?? '';
  return {
    secret: read(env, 'FORWARD_SECRET') ?? '',
    host: read(env, 'FORWARD_HOST') ?? '127.0.0.1',
    port: readInt(env, 'FORWARD_PORT', 5030),
    maxBodyBytes: readInt(env, 'FORWARD_MAX_BODY_BYTES', 1_000_000),
    linkIntervalMs: readInt(env, 'LINK_INTERVAL_SECONDS', 30) * 1000,
    linking: {
      // Off by default. Registering devices in Traccar changes another system's state, so it is a
      // step someone turns on deliberately, not a default a deployment inherits.
      enabled: read(env, 'LINKING_ENABLED') === '1',
    },
    maintenance: read(env, 'MAINTENANCE') === '1',
    // Off unless `PROTOCOL_ENFORCEMENT=1`: with the flag off a mismatch is stored and counted, so the
    // rule can be measured against the real fleet before it is allowed to refuse a record.
    protocolEnforcement: read(env, 'PROTOCOL_ENFORCEMENT') === '1',
    traccarDbUrl: read(env, 'TRACCAR_DB_URL') ?? '',
    // The device allowance on the Traccar account the ingest writes to. It is a diagnostic label, not a
  // cap: the client uses it only to tell "the account is full" from "the account may not write", both
  // of which Traccar reports with the same message. The real cap is the account's `devicelimit`, which
  // is 500 on the limited ingest account; this number exists so the two are told apart correctly.
  traccarDeviceLimit: readInt(env, 'TRACCAR_DEVICE_LIMIT', 500),
    // The group a device registered here joins, so the commands account's single group grant covers
    // it. Read as a number and not as a name: Traccar addresses a group by id, and the id is the
    // server's, not something the repository can know.
    traccarDeviceGroupId: readInt(env, 'TRACCAR_DEVICE_GROUP_ID', 0),
    coalesce: {
      windowMs: readInt(env, 'FORWARD_COALESCE_WINDOW_MS', 100),
      maxBatch: readInt(env, 'FORWARD_COALESCE_MAX_BATCH', 200),
      maxQueue: readInt(env, 'FORWARD_COALESCE_MAX_QUEUE', 5_000),
      maxConcurrent: readInt(env, 'FORWARD_COALESCE_MAX_CONCURRENT', 1),
    },
    replay: {
      // Off unless `REPLAY_ENABLED=1` and a token is configured. Reading Traccar's stored positions
      // writes rows into the fleet's history, so it starts when someone says so - not because a
      // deployment happened to carry a token. A run without a token could only read a Traccar with
      // authentication switched off, which is the opposite of how this is deployed.
      enabled: read(env, 'REPLAY_ENABLED') === '1' && token !== '',
      // The table is the default whenever there is an account to read it with: the cursor is a
      // serverTime cursor, and only the table answers in that clock. A deployment with no read-only
      // account falls back to the API and says so loudly, because that reader cannot recover a late
      // upload and the difference must not be discovered by losing positions.
      reader: read(env, 'REPLAY_READER') === 'api' ? 'api' : 'sql',
      // Its own setting, never TRACCAR_DB_URL: the positions account is read-only on tc_positions,
      // the device directory account reads tc_devices. Sharing one URL would give replay whatever the
      // linker has and hide the day the positions account is missing.
      dbUrl: read(env, 'TRACCAR_REPLAY_DB_URL') ?? '',
      // Rows per query. A device that uploads its whole buffer at once arrives as one instant with
      // thousands of rows; reading it in pages keeps memory bounded and the cursor resumable. Clamped
      // to the reader's hard cap, because a page that the reader silently shortens would look like a
      // finished chunk.
      pageSize: Math.max(1, Math.min(readInt(env, 'REPLAY_PAGE_SIZE', 5_000), MAX_PAGE)),
      url: read(env, 'TRACCAR_URL') ?? 'http://127.0.0.1:8082',
      token,
      intervalMs: readInt(env, 'REPLAY_INTERVAL_SECONDS', 300) * 1000,
      retentionMs: readInt(env, 'REPLAY_RETENTION_HOURS', 168) * 3_600_000,
      chunkMs: readInt(env, 'REPLAY_CHUNK_MINUTES', 60) * 60_000,
      overlapMs: readInt(env, 'REPLAY_OVERLAP_MINUTES', 5) * 60_000,
      maxPositions: readInt(env, 'REPLAY_MAX_POSITIONS', 200_000),
      sweep: {
        enabled: read(env, 'REPLAY_SWEEP_ENABLED') !== '0',
        lookbackMs: readInt(env, 'REPLAY_SWEEP_LOOKBACK_MINUTES', 360) * 60_000,
        // Defaults to the whole recoverable window, not a day: a row committed two days behind the
        // cursor is still in Traccar, and a reconciliation that cannot reach it is a loss with a
        // longer fuse. The cadence, not the window, is what bounds the cost.
        reconcileMs: readInt(env, 'REPLAY_RECONCILE_HOURS', readInt(env, 'REPLAY_RETENTION_HOURS', 168)) * 3_600_000,
        reconcileEveryMs: readInt(env, 'REPLAY_RECONCILE_INTERVAL_SECONDS', 21_600) * 1000,
        graceMs: readInt(env, 'REPLAY_SWEEP_GRACE_SECONDS', 120) * 1000,
        maxPerDevice: readInt(env, 'REPLAY_SWEEP_MAX_PER_DEVICE', 5_000),
      },
    },
  };
}
