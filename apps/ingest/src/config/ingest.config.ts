const int = (name: string, fallback: number): number => {
  const v = process.env[name];
  return v ? Number(v) : fallback;
};

export const ingestConfig = {
  port: int('INGEST_PORT', 5027),
  /**
   * Concox GT06 family devices listen on their own port. Left unset by default so the ingest opens
   * exactly the port it opened before; set INGEST_GT06_PORT to open it.
   */
  gt06Port: process.env.INGEST_GT06_PORT ? int('INGEST_GT06_PORT', 0) : undefined,
  /**
   * Which interface the device port listens on. The default accepts every network, which is how a
   * tracker port ends up reachable from the internet; set INGEST_HOST to the private address the
   * devices arrive on (a VPN or APN interface) and the port is closed everywhere else.
   */
  host: process.env.INGEST_HOST ?? '0.0.0.0',
  /**
   * Per-address cap. Trackers on one mobile APN share a single public address, so this has to sit
   * well above a single fleet's size; INGEST_MAX_CONNECTIONS caps the server as a whole.
   */
  maxConnectionsPerIp: int('INGEST_MAX_CONNECTIONS_PER_IP', 500),
  maxConnections: int('INGEST_MAX_CONNECTIONS', 5000),
  idleTimeoutMs: int('INGEST_IDLE_TIMEOUT_SECONDS', 300) * 1000,
  retentionMonths: int('RETENTION_MONTHS', 12),
  rawPacketRetentionDays: int('RAW_PACKET_RETENTION_DAYS', 14),
};
