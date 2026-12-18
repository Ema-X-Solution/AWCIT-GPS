/**
 * What an admin screen says about a device, from the facts the server already holds.
 *
 * The states are the ones Amr named, in his order: being prepared, a link that failed and is being
 * retried, linked and waiting for the first call, connected and waiting for a valid fix, the first
 * valid position, and a device whose clock is ahead of the server. A wrong clock is its own state
 * because it is the reason a position is refused - a screen that showed "waiting for a fix" would
 * send an installer to the antenna when the device's own time is the problem.
 *
 * Nothing here reads a secret or an address: the states are derived from the registration row alone.
 */
export type DeviceState =
  | 'preparing'
  | 'link-retrying'
  | 'linked-waiting'
  | 'connected-no-fix'
  | 'first-fix'
  | 'future-time';

export interface DeviceStateFacts {
  /**
   * How the device reaches us. A direct device talks to our own listener and never gets a Traccar id,
   * so the Traccar link is not a step it has to pass: treating a missing id as "preparing" shows a
   * working Teltonika that is sending positions as a device that has not been set up yet.
   */
  route?: 'direct' | 'gateway' | null;
  /** The Traccar device id, once the linker has one. Null means the link has not completed. */
  traccarDeviceId: number | null;
  /** When the linker last tried. Set with a null id means the attempt failed. */
  linkAttemptedAt: string | null;
  /** The last time the device itself called. */
  lastSeenAt: string | null;
  /** Whether any live position has ever had a valid fix. */
  hasValidFix: boolean;
  /** True when the ingest refused a frame because the device's timestamp was in the future. */
  futureTimeRejected?: boolean;
}

/**
 * How long a future-time refusal keeps the device in the `future-time` state.
 *
 * The refusal is stored as the last time it happened, so the state has to expire or a device whose
 * clock was fixed months ago would still be shown as broken. One hour is long enough that a device
 * reporting every few minutes never leaves the state while its clock is still wrong - every frame is
 * refused, so the timestamp keeps moving - and short enough that the screen clears itself once the
 * device is corrected, without anyone having to reset a flag.
 */
export const FUTURE_REJECTION_WINDOW_MS = 60 * 60_000;

/** Whether a stored refusal is recent enough to be the device's current state. */
export function isFutureRejectionRecent(futureRejectedAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!futureRejectedAt) return false;
  const at = Date.parse(futureRejectedAt);
  if (!Number.isFinite(at)) return false;
  return now - at < FUTURE_REJECTION_WINDOW_MS;
}

export function deviceState(facts: DeviceStateFacts): DeviceState {
  if (facts.futureTimeRejected) return 'future-time';
  // A direct device is ready as soon as it exists: there is no link to wait for.
  const linked = facts.route === 'direct' || facts.traccarDeviceId !== null;
  if (!linked) {
    return facts.linkAttemptedAt === null ? 'preparing' : 'link-retrying';
  }
  if (facts.lastSeenAt === null) return 'linked-waiting';
  return facts.hasValidFix ? 'first-fix' : 'connected-no-fix';
}

/**
 * How full the account's device allowance is.
 *
 * `unknown` is a state of its own: a number that could not be read is not zero, and a screen that
 * printed "0 of 500" for an unreadable limit would report an empty account that may be full.
 */
export type CapacityState = 'unknown' | 'ok' | 'warning' | 'critical' | 'full';

export const CAPACITY_WARNING_RATIO = 0.8;
export const CAPACITY_CRITICAL_RATIO = 0.9;

export function capacityState(used: number | null, limit: number | null): CapacityState {
  if (used === null || limit === null || !Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
    return 'unknown';
  }
  if (used >= limit) return 'full';
  const ratio = used / limit;
  if (ratio >= CAPACITY_CRITICAL_RATIO) return 'critical';
  if (ratio >= CAPACITY_WARNING_RATIO) return 'warning';
  return 'ok';
}
