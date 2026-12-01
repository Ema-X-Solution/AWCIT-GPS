import { Rules, rules as defaultRules } from './rules.config';

export interface OverspeedState { overSince: number | null; alerted: boolean }
export const emptyOverspeedState = (): OverspeedState => ({ overSince: null, alerted: false });

/** One alert per overspeed episode: speed above the limit for a continuous period. */
export function checkOverspeed(
  state: OverspeedState, ts: number, speedKmh: number, limitKmh: number, rules: Rules = defaultRules,
): { state: OverspeedState; alert: boolean } {
  if (speedKmh <= limitKmh) return { state: emptyOverspeedState(), alert: false };
  const overSince = state.overSince ?? ts;
  const due = !state.alerted && ts - overSince >= rules.overspeedAfterMs;
  return { state: { overSince, alerted: state.alerted || due }, alert: due };
}
