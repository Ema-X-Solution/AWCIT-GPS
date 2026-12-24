const int = (name: string, fallback: number): number => {
  const v = process.env[name];
  return v ? Number(v) : fallback;
};

export const ingestConfig = {
  port: int('INGEST_PORT', 5027),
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
  /**
   * How long a late arrival is protected. A device that has been offline uploads buffered history whose
   * timestamps may already be past the retention cutoff; without this, those rows would be deleted
   * seconds after they arrived, and they may be the only copy we have.
   */
  lateArrivalGraceDays: int('LATE_ARRIVAL_GRACE_DAYS', 7),
  rawPacketRetentionDays: int('RAW_PACKET_RETENTION_DAYS', 14),
  /**
   * The fleet's own offset from UTC, for the weekly grid of an alert rule. The grid is stored as
   * Sunday 00:00 first in the fleet's local time, and positions carry UTC, so the engine has to know
   * which local hour a position fell in. The default is Saudi Arabia (UTC+3), where this fleet and its
   * client are; a fleet elsewhere sets ALERT_SCHEDULE_UTC_OFFSET_MINUTES.
   */
  alertScheduleUtcOffsetMinutes: int('ALERT_SCHEDULE_UTC_OFFSET_MINUTES', 180),
  /**
   * How often the alert sweeper runs. The two rules no position can decide - a vehicle that has gone
   * quiet, and a SIM that is about to expire - are asked of the database on this interval, not on the
   * position path. A minute is the granularity of both questions.
   */
  alertSweepSeconds: int('ALERT_SWEEP_SECONDS', 60),
};
