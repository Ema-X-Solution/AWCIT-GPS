import type { CapacityState, DeviceState } from '@/lib/device-state';

/**
 * The badge an admin screen shows for one device state, and the capacity line above the table.
 *
 * The words come in as props: the screen owns the language, this component owns the colour and the
 * shape, so the same badge is used by the devices table and the activation screen without a second
 * copy of the state machine.
 */
const TONE: Record<DeviceState, string> = {
  preparing: 'bg-shell-2 text-ink-dim',
  'link-retrying': 'bg-amber-100 text-amber-900',
  'linked-waiting': 'bg-sky-100 text-sky-900',
  'connected-no-fix': 'bg-amber-100 text-amber-900',
  'first-fix': 'bg-emerald-100 text-emerald-900',
  'future-time': 'bg-red-100 text-red-900',
};

export function DeviceStateBadge({ state, label }: { state: DeviceState; label: string }) {
  return (
    <span data-testid={`device-state-${state}`} data-state={state}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] ${TONE[state]}`}>
      {label}
    </span>
  );
}

const CAPACITY_TONE: Record<CapacityState, string> = {
  unknown: 'text-ink-dim',
  ok: 'text-ink-dim',
  warning: 'text-amber-700',
  critical: 'text-orange-700',
  full: 'text-red-700',
};

export function CapacityLine({ state, used, limit, text }: {
  state: CapacityState; used: number | null; limit: number | null; text: string;
}) {
  return (
    <p data-testid={`capacity-${state}`} data-state={state} className={`text-[12px] ${CAPACITY_TONE[state]}`}>
      {state === 'unknown' ? text : `${text} ${used} / ${limit}`}
    </p>
  );
}
