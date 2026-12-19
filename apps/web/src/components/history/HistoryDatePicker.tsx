'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n';
import type { PresetKey } from '@/lib/history';
import { ChevronIcon } from '../ui/icons';

const PRESETS: PresetKey[] = ['today', 'yesterday', 'twoDays', 'threeDays', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];

const pad = (n: number) => String(n).padStart(2, '0');

/** The reference's calendar glyph beside the dialog title. */
const CalendarIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className}>
    <rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
  </svg>
);
const dateText = (d: Date) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
const timeText = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

interface Props {
  from: Date;
  to: Date;
  anchor: HTMLElement | null;
  onRange: (from: Date, to: Date) => void;
  onPreset: (preset: PresetKey) => void;
  onClose: () => void;
}

/**
 * The reference's datepicker: a floating dialog, not a block inside the panel.
 *
 * It carries the eight templates in one column of 130x33 cells, two month grids, the two times under
 * من and إلى with the date beside each, and the two buttons. It is drawn in a portal so the panel's own
 * edge cannot clip it, and it closes on a click outside or Escape.
 */
export function HistoryDatePicker({ from, to, anchor, onRange, onPreset, onClose }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [day, setDay] = useState<Date>(from);
  const [month, setMonth] = useState<Date>(new Date(from.getFullYear(), from.getMonth(), 1));
  const [fromTime, setFromTime] = useState(timeText(from));
  const [toTime, setToTime] = useState(timeText(to));

  // Under the field, or above it when there is no room below.
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const width = 678;
    const height = 479;
    const below = r.bottom + 8;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 8) : below;
    const left = Math.min(Math.max(8, r.left - 12), window.innerWidth - width - 8);
    setPos({ top, left });
  }, [anchor]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // A click inside the dialog must not close it before the click lands: mousedown fires first.
      if (target?.closest?.('[data-history-datepicker]')) return;
      if (anchor?.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);

  const months = [month, new Date(month.getFullYear(), month.getMonth() + 1, 1)];
  // The reference's own weekday row prints "ال" in every cell; matching it is cheaper than explaining it.
  const weekdays = Array.from({ length: 7 }, () => 'ال');

  const commit = () => {
    const [fh, fm] = fromTime.split(':').map(Number);
    const [th, tm] = toTime.split(':').map(Number);
    onRange(
      new Date(day.getFullYear(), day.getMonth(), day.getDate(), fh || 0, fm || 0),
      new Date(day.getFullYear(), day.getMonth(), day.getDate(), th || 0, tm || 0),
    );
    onClose();
  };

  const grid = (m: Date) => {
    const first = new Date(m.getFullYear(), m.getMonth(), 1);
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const lead = first.getDay();
    const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) cells.push(new Date(m.getFullYear(), m.getMonth(), d));
    return (
      <div className="w-[254px]">
        <div className="mb-1 flex items-center justify-between text-[13px] font-medium text-ink">
          <button type="button" onClick={() => setMonth(new Date(m.getFullYear(), m.getMonth() - 1, 1))} className="grid size-6 place-items-center text-ink-dim"><ChevronIcon className="size-3.5 rotate-90" /></button>
          <span>{new Intl.DateTimeFormat('ar', { month: 'long', year: 'numeric' }).format(m)}</span>
          <button type="button" onClick={() => setMonth(new Date(m.getFullYear(), m.getMonth() + 1, 1))} className="grid size-6 place-items-center text-ink-dim"><ChevronIcon className="size-3.5 -rotate-90" /></button>
        </div>
        <div className="grid grid-cols-7 gap-y-1 text-center text-[11px] text-ink-dim">
          {weekdays.map((w, i) => <span key={i}>{w}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5 text-center text-[12px]">
          {cells.map((c, i) => c === null
            ? <span key={i} />
            : (
              <button key={i} type="button" onClick={() => setDay(c)}
                className={`mx-auto grid size-7 place-items-center rounded-full ${sameDay(c, day) ? 'bg-[#0AA5CA] text-white' : 'text-ink hover:bg-shell-2'}`}>
                {c.getDate()}
              </button>
            ))}
        </div>
      </div>
    );
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div ref={box} data-history-datepicker style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: 678 }}
      className="z-[1400] rounded-[12px] bg-shell p-3 shadow-2xl ring-1 ring-line">
      {/* The header cluster sits at the dialog's own start, 18px off that edge, as the reference has it:
          the calendar glyph, the title, then the close. */}
      <div className="mb-2 flex items-center gap-2 pe-1.5">
        <CalendarIcon className="size-5 text-[#0AA5CA]" />
        <span className="text-[14px] font-medium text-ink">{t.history.apply}</span>
        <button type="button" onClick={onClose} aria-label={t.history.cancel} className="ms-1 grid size-6 place-items-center text-ink-dim">×</button>
      </div>

      <div className="flex items-start gap-3" dir="ltr">
        {/* The eight templates: one column on the left edge, 33 high on a 37px pitch. */}
        <div className="flex w-[180px] flex-none flex-col items-end border-e border-field-line pe-3">
          {PRESETS.map((p) => (
            <button key={p} type="button" onClick={() => onPreset(p)}
              className="mb-1 h-[33px] w-[130px] rounded-lg px-3 text-end text-[14px] text-ink hover:bg-shell-2">{t.history.presets[p]}</button>
          ))}
        </div>
        {/* The current month takes the right grid and the next month sits to its left, as the reference
            orders them. The strip is LTR, so the pair is drawn next-month first. */}
        <div className="flex flex-1 items-start justify-between gap-2">{[...months].reverse().map((m, i) => <div key={i}>{grid(m)}</div>)}</div>
      </div>

      <div className="mt-3 flex items-end border-t border-field-line pt-3">
        <div className="flex items-end gap-2" dir="ltr">
          <label className="flex flex-col items-start gap-1 text-[12px] text-ink-dim">{t.history.to}
            <span className="flex items-center gap-1">
              <input type="text" inputMode="numeric" data-history-time="to" value={toTime} onChange={(e) => setToTime(e.target.value)}
                className="h-[32px] w-[88px] rounded-[8px] border border-field-line bg-shell px-2 text-[12px] text-ink" />
              <span dir="ltr" className="grid h-[32px] w-[92px] place-items-center rounded-[8px] bg-[#F3F5F7] text-[13px] text-ink">{dateText(day)}</span>
            </span>
          </label>
          <span aria-hidden className="mb-4 block h-px w-[9px] bg-line" />
          <label className="flex flex-col items-start gap-1 text-[12px] text-ink-dim">{t.history.from}
            <span className="flex items-center gap-1">
              <input type="text" inputMode="numeric" data-history-time="from" value={fromTime} onChange={(e) => setFromTime(e.target.value)}
                className="h-[32px] w-[88px] rounded-[8px] border border-field-line bg-shell px-2 text-[12px] text-ink" />
              <span dir="ltr" className="grid h-[32px] w-[92px] place-items-center rounded-[8px] bg-[#F3F5F7] text-[13px] text-ink">{dateText(day)}</span>
            </span>
          </label>
        </div>
      </div>

      {/* The two buttons own the dialog's bottom corners: إلغاء alone at the end corner, حدد التاريخ
          at the start corner. */}
      <div className="mt-3 flex items-center justify-between">
        <button type="button" onClick={onClose} className="h-[34px] rounded-lg px-4 text-[12px] text-ink-dim ring-1 ring-line">{t.history.cancel}</button>
        <button type="button" onClick={commit} data-history-apply className="h-[34px] rounded-lg bg-[#0AA5CA] px-4 text-[12px] font-medium text-white">{t.history.apply}</button>
      </div>
    </div>,
    document.body,
  );
}
