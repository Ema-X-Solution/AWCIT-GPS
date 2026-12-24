'use client';

/**
 * A switch, drawn once.
 *
 * The dashboard grew three shapes of the same control (the geofence table's 30×16 pill, the groups
 * page's checkbox, a bare input). This is the platform's own: a 30×16 track with a 12px knob, and
 * the label beside it. It is a button with `role="switch"`, so a keyboard reaches it and a screen
 * reader says whether it is on.
 */
export function Switch({ checked, onChange, label, disabled }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The accessible name: the row's own label, not "on"/"off". */
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[16px] w-[30px] shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${checked ? 'bg-brand' : 'bg-[#D9DEE5]'}`}
    >
      <span className={`absolute top-[2px] size-[12px] rounded-full bg-white transition ${checked ? 'start-[16px]' : 'start-[2px]'}`} />
    </button>
  );
}

/** A switch with its label on one line, the way the notifications tab lists eight of them. */
export function SwitchRow({ checked, onChange, label, disabled }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-[7px]">
      <span className="text-[12.5px] text-ink">{label}</span>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}
