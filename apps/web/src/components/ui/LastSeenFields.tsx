'use client';

interface Props {
  /** The minutes typed in each box, as typed. */
  online: string;
  offline: string;
  onChange: (next: { online: string; offline: string }) => void;
  onlineLabel: string;
  offlineLabel: string;
  placeholder: string;
  ariaLabel: string;
}

const digits = (value: string) => value.replace(/[^\d]/g, '').slice(0, 9);

/**
 * The two last-contact boxes, in minutes. They are separate conditions, not a range: the first
 * keeps what was seen within that many minutes, the second what was seen longer ago than that.
 */
export function LastSeenFields({ online, offline, onChange, onlineLabel, offlineLabel, placeholder, ariaLabel }: Props) {
  const box = 'h-[30px] w-full rounded-[10px] bg-shell-2 px-3 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="block">
        <span className="mb-1 block text-[11.5px] text-ink-dim">{onlineLabel}</span>
        <input value={online} onChange={(e) => onChange({ online: digits(e.target.value), offline })} inputMode="numeric" dir="ltr"
          placeholder={placeholder} aria-label={`${ariaLabel} ${onlineLabel}`} className={`${box} text-start`} />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11.5px] text-ink-dim">{offlineLabel}</span>
        <input value={offline} onChange={(e) => onChange({ online, offline: digits(e.target.value) })} inputMode="numeric" dir="ltr"
          placeholder={placeholder} aria-label={`${ariaLabel} ${offlineLabel}`} className={`${box} text-start`} />
      </label>
    </div>
  );
}
