const int = (name: string, fallback: number): number => {
  const v = process.env[name];
  return v ? Number(v) : fallback;
};

export const ingestConfig = {
  port: int('INGEST_PORT', 5027),
  maxConnectionsPerIp: int('INGEST_MAX_CONNECTIONS_PER_IP', 20),
  idleTimeoutMs: int('INGEST_IDLE_TIMEOUT_SECONDS', 300) * 1000,
  retentionMonths: int('RETENTION_MONTHS', 12),
  rawPacketRetentionDays: int('RAW_PACKET_RETENTION_DAYS', 14),
};
