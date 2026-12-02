const int = (name: string, fallback: number): number => {
  const v = process.env[name];
  return v ? Number(v) : fallback;
};

/**
 * Reverse geocoding (address text for the latest position).
 * Defaults follow the public Nominatim usage policy: a descriptive
 * User-Agent and at most one request per second. Point GEOCODE_URL at a
 * self-hosted Nominatim for production load.
 * Getters read env at call time so tests can override values.
 */
export const geocodeConfig = {
  get enabled() { return process.env.GEOCODE_ENABLED !== '0'; },
  get url() { return process.env.GEOCODE_URL ?? 'https://nominatim.openstreetmap.org/reverse'; },
  get userAgent() { return process.env.GEOCODE_USER_AGENT ?? 'AWCIT-GPS/1.0 (https://awcit.tech)'; },
  get language() { return process.env.GEOCODE_LANGUAGE ?? 'ar'; },
  get minMoveM() { return int('GEOCODE_MIN_MOVE_M', 150); },
  get minIntervalMs() { return int('GEOCODE_MIN_INTERVAL_MS', 1100); },
  get timeoutMs() { return int('GEOCODE_TIMEOUT_MS', 10_000); },
};
