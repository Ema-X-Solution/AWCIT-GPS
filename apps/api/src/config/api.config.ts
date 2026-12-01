export const apiConfig = {
  port: Number(process.env.API_PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? '',
  jwtExpiresIn: '12h' as const,
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** A vehicle with no update for this long shows as offline. */
  offlineAfterSeconds: Number(process.env.OFFLINE_AFTER_SECONDS ?? 600),
};
