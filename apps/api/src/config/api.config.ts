export const apiConfig = {
  port: Number(process.env.API_PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? '',
  jwtExpiresIn: '12h' as const,
  databaseUrl: process.env.DATABASE_URL ?? '',
  /**
   * Origins, besides this host, whose cookie writes are allowed.
   *
   * A cookie write is refused unless the Origin's host matches the request's Host, which is the
   * protection against another site driving the session. A proxy that rewrites Host - the dashboard's
   * own `/api` rewrite does, and so does any front proxy that does not pass it through - makes the
   * two differ for a request that is genuinely same-site, so the deployment names its own origin here.
   * Empty means same-host only.
   */
  allowedOrigins: (process.env.API_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  /** A vehicle with no update for this long shows as offline. */
  offlineAfterSeconds: Number(process.env.OFFLINE_AFTER_SECONDS ?? 600),
};
