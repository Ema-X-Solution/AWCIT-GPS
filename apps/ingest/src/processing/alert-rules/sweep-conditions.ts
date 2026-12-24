/**
 * The two alert types no position can decide, as plain functions.
 *
 * «المدة الغير متصلة» and «انتهاء صلاحية الجهاز» are about the absence of data and about a date, so
 * they cannot ride the position path: the engine would have nothing to feed them. They are decided by a
 * sweep on a timer instead, and the decisions themselves are here, pure, so the arithmetic and the
 * re-fire rule are provable without a database.
 */

const MINUTE_MS = 60_000;

/**
 * How long a vehicle has been quiet, in whole minutes, or null when there is nothing to judge.
 *
 * A vehicle that has never reported is not disconnected: it has never been connected. Reading a null
 * `lastPositionAt` as an outage would alert about every car in the fleet the moment the rule is saved.
 */
export function quietMinutes(lastPositionAt: Date | null | undefined, now: Date): number | null {
  if (!lastPositionAt) return null;
  const gap = now.getTime() - lastPositionAt.getTime();
  if (!Number.isFinite(gap) || gap <= 0) return null;
  return Math.floor(gap / MINUTE_MS);
}

/** Whether the outage is long enough for the rule to fire. */
export function offlineDue(lastPositionAt: Date | null | undefined, now: Date, offlineMinutes: number): boolean {
  const quiet = quietMinutes(lastPositionAt, now);
  return quiet !== null && quiet >= offlineMinutes;
}

/** The identity of one outage: the instant the vehicle went quiet. A new position starts a new one. */
export const outageKey = (lastPositionAt: Date): string => lastPositionAt.toISOString();

/** The SIM states a rule can ask for, out of the four the form offers. */
export type ExpiryState = 'expired' | 'expiring' | 'sim_expired' | 'sim_expiring';

/**
 * Whether a vehicle's SIM date matches the state the rule asks for.
 *
 * Only the two SIM states have a source: `Vehicle.simExpiresAt`. The device half (`expired`,
 * `expiring`) has no column behind it - nothing in the schema records when the tracker itself expires -
 * so it never matches. It is left out on purpose rather than guessed at from the SIM date.
 */
export function simExpiryMatches(simExpiresAt: Date | null | undefined, today: Date, days: number, state: string): boolean {
  if (!simExpiresAt) return false;
  if (state !== 'sim_expired' && state !== 'sim_expiring') return false;
  const day = startOfDay(simExpiresAt);
  const now = startOfDay(today);
  if (state === 'sim_expired') return day.getTime() < now.getTime();
  const until = new Date(now.getTime() + days * 24 * 60 * MINUTE_MS);
  return day.getTime() >= now.getTime() && day.getTime() <= until.getTime();
}

/**
 * The identity of one expiry alert: the date and the state it was raised for.
 *
 * A date condition is true every day until the date passes, so without this the sweep would raise the
 * same expiry every minute. The alert re-fires when the date is edited or the state changes.
 */
export const expiryKey = (simExpiresAt: Date, state: string): string =>
  `${startOfDay(simExpiresAt).toISOString().slice(0, 10)}|${state}`;

/** A date with the time stripped, in UTC: the SIM column is a date, and so is this comparison. */
export function startOfDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

/** A date as the platform shows it everywhere else: dd/mm/yyyy. */
export function formatDate(value: Date): string {
  const day = String(value.getUTCDate()).padStart(2, '0');
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${value.getUTCFullYear()}`;
}
