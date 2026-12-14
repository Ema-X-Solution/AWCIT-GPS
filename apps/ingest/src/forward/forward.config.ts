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
   * Traccar's own PostgreSQL, read-only, used only to map an IMEI to Traccar's device id. Its REST
   * device list is broken on 6.18.1 with a service-account token, so this is the reliable path.
   */
  traccarDbUrl: string;
  replay: {
    enabled: boolean;
    /** Traccar's own API, bound to loopback. */
    url: string;
    /** Service-account token (`web.serviceAccountToken` in Traccar's configuration). */
    token: string;
    intervalMs: number;
    /** How far back each run starts. Must cover the longest outage the fleet can survive. */
    lookbackMs: number;
    /** Re-reads a little of what the previous run already saw, so clock skew cannot open a gap. */
    overlapMs: number;
    /** Upper bound on positions handled in one run, so a first run on a long window cannot stall. */
    maxPositions: number;
  };
}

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
    traccarDbUrl: read(env, 'TRACCAR_DB_URL') ?? '',
    replay: {
      // A replay run without a token could only read a Traccar with authentication switched off,
      // which is the opposite of how this is deployed. Off unless both are configured.
      enabled: read(env, 'REPLAY_ENABLED') !== '0' && token !== '',
      url: read(env, 'TRACCAR_URL') ?? 'http://127.0.0.1:8082',
      token,
      intervalMs: readInt(env, 'REPLAY_INTERVAL_SECONDS', 300) * 1000,
      lookbackMs: readInt(env, 'REPLAY_LOOKBACK_MINUTES', 60) * 60_000,
      overlapMs: readInt(env, 'REPLAY_OVERLAP_MINUTES', 5) * 60_000,
      maxPositions: readInt(env, 'REPLAY_MAX_POSITIONS', 200_000),
    },
  };
}
