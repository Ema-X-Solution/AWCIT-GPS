/**
 * Where an activation stands, from the only clock that survives closing the screen.
 *
 * The phases are measured from the server's `secondsSinceRegistration`, not from a counter in the
 * component: a counter that stops after N polls stops telling the truth the moment a device takes
 * longer than that, and a counter that restarts when the screen reopens turns a stalled installation
 * back into a fresh one.
 *
 * The thresholds are inclusive at their start: at exactly 5 minutes the guidance phase begins, at
 * exactly 15 minutes the device is reported as registered and never connected. Nothing here hides the
 * fact that the screen should keep watching - `stillWatching` says so, and it never turns false.
 */
export type ActivationPhase = 'waiting' | 'guidance' | 'stalled';

export const PHASE_GUIDANCE_SECONDS = 5 * 60;
export const PHASE_STALLED_SECONDS = 15 * 60;

export function activationPhase(secondsSinceRegistration: number): ActivationPhase {
  const seconds = Number.isFinite(secondsSinceRegistration) ? Math.max(0, secondsSinceRegistration) : 0;
  if (seconds < PHASE_GUIDANCE_SECONDS) return 'waiting';
  if (seconds < PHASE_STALLED_SECONDS) return 'guidance';
  return 'stalled';
}

/**
 * What the screen should say about the connection, with replay kept apart from a live device.
 *
 * A replayed position proves the system received a record, not that the device is connected now. A
 * device that connected but has no fix yet is connected, and must not be described as one that never
 * called.
 */
export type ContactState = 'never' | 'replayed-only' | 'live-no-fix' | 'live-with-fix';

export function contactState(contact: {
  firstLiveReceivedAt: string | null;
  firstReplayedReceivedAt: string | null;
  hasValidFix: boolean;
} | null): ContactState {
  if (!contact) return 'never';
  if (contact.hasValidFix && contact.firstLiveReceivedAt) return 'live-with-fix';
  if (contact.firstLiveReceivedAt) return 'live-no-fix';
  if (contact.firstReplayedReceivedAt) return 'replayed-only';
  return 'never';
}
