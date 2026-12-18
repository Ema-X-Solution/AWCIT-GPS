/**
 * How full the Traccar account's device allowance is, and how the limit is read.
 *
 * Plain functions, no Nest decorators: the api's test suite imports logic modules, not services, so
 * everything worth proving lives here and `CapacityService` only wires it to the database.
 *
 * The allowance is the one limit that fails in the wrong direction: our api accepts a device, Traccar
 * refuses to create it, and the operator sees a success and a vehicle that never reports. So the
 * useful moment is the approach to the limit, not the failure.
 *
 * The limit is read from Traccar itself rather than kept as a number in this deployment's config: a
 * copy would drift from the account the first time someone raises it in Traccar, and a screen that
 * reports a limit nobody enforces is worse than one that reports nothing. When it cannot be read the
 * answer is `null` and the band is `unknown` - a number that could not be read is not zero, and
 * "0 of 500" on an unreadable limit would report an empty account that may be full.
 */
export type CapacityBand = 'unknown' | 'ok' | 'warning' | 'critical' | 'full';

export interface CapacityReading {
  /**
   * Devices that count against the Traccar account's allowance: the ones routed through it.
   *
   * This used to be every device this deployment holds, which counted the direct-protocol devices too
   * - they never reach Traccar and the account's limit has nothing to do with them. The number the
   * screen shows and the number the account enforces have to count the same population.
   */
  used: number;
  /** Devices our own listener talks to directly; they do not count against the account. */
  direct: number;
  /** Devices with no vehicle linked yet, counted separately so they are visible without being hidden. */
  unlinked: number;
  /** The account's allowance, or null when it could not be read. */
  limit: number | null;
  band: CapacityBand;
}

export const CAPACITY_WARNING_RATIO = 0.8;
export const CAPACITY_CRITICAL_RATIO = 0.9;

/** The band for a used/limit pair, with `null` (or a non-positive limit) meaning "not known". */
export function capacityBand(used: number, limit: number | null): CapacityBand {
  if (limit === null || !Number.isFinite(limit) || limit <= 0) return 'unknown';
  if (used >= limit) return 'full';
  const ratio = used / limit;
  if (ratio >= CAPACITY_CRITICAL_RATIO) return 'critical';
  if (ratio >= CAPACITY_WARNING_RATIO) return 'warning';
  return 'ok';
}

export interface TraccarAccount {
  url: string;
  token: string;
  accountId: number | null;
}

/**
 * The account's `deviceLimit` from Traccar, or null.
 *
 * One bounded request with a short timeout: the devices screen must render whether or not Traccar
 * answers, and a hung request here would hold the whole page. A failure returns null and says why in
 * the log - the token and the account's details are never logged and never returned.
 */
export async function readTraccarDeviceLimit(
  account: TraccarAccount,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000,
  warn: (message: string) => void = () => {},
): Promise<number | null> {
  const { url, token, accountId } = account;
  if (!url || !token || !accountId) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/users/${accountId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      warn(`Traccar refused the account read: HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as { deviceLimit?: unknown };
    const limit = Number(body.deviceLimit);
    return Number.isFinite(limit) ? limit : null;
  } catch (err) {
    warn(`Traccar account read failed: ${(err as Error).message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
