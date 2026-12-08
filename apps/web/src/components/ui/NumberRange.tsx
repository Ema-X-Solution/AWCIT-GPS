'use client';

interface Props {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  fromLabel: string;
  toLabel: string;
  unit: string;
  unitLabel: string;
}

const digits = (value: string) => value.replace(/[^\d]/g, '').slice(0, 9);

/** Two whole-number boxes, "from" and "to", with the unit shown inside each one. */
export function NumberRange({ from, to, onChange, fromLabel, toLabel, unit, unitLabel }: Props) {
  const box = 'h-9 w-full rounded-lg bg-shell-2 px-3 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="block">
        <span className="mb-1 block text-[11.5px] text-ink-dim">{fromLabel}</span>
        <input value={from} onChange={(e) => onChange({ from: digits(e.target.value), to })} inputMode="numeric" dir="ltr"
          placeholder={unit} aria-label={`${fromLabel} ${unitLabel}`} className={`${box} text-start`} />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11.5px] text-ink-dim">{toLabel}</span>
        <input value={to} onChange={(e) => onChange({ from, to: digits(e.target.value) })} inputMode="numeric" dir="ltr"
          placeholder={unit} aria-label={`${toLabel} ${unitLabel}`} className={`${box} text-start`} />
      </label>
    </div>
  );
}
