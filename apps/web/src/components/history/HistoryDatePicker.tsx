'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n';
import { presetRange, type PresetKey } from '@/lib/history';
import { APP_TIME_ZONE, fromZone, zoneDateText, zoneParts, zoneTimeText } from '@/lib/time-zone';
import { ChevronIcon } from '../ui/icons';

const PRESETS: PresetKey[] = ['today', 'yesterday', 'twoDays', 'threeDays', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];

const pad = (n: number) => String(n).padStart(2, '0');

/** The reference's calendar glyph beside the dialog title. */
const CalendarIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className}>
    <rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
  </svg>
);
// Every date and time in this dialog is read and written in the platform's own zone (Asia/Riyadh):
// the operator types midnight in Riyadh, not midnight where the laptop is standing.
const dateText = (d: Date) => zoneDateText(d);
const timeText = (d: Date) => zoneTimeText(d);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/**
 * The calendar's own day for an instant: a local Date carrying Riyadh's year, month and day, so the
 * grid highlights the day Riyadh is on. The instant is rebuilt from those parts by fromZone at commit.
 */
const startOfDay = (d: Date) => {
  const p = zoneParts(d);
  return new Date(p.year, p.month - 1, p.day);
};
/** dd-mm-yyyy back to a date; null when the text is not a date the operator could have meant. */
const parseDateText = (text: string): Date | null => {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isNaN(d.getTime()) ? null : d;
};

interface Props {
  from: Date;
  to: Date;
  anchor: HTMLElement | null;
  onRange: (from: Date, to: Date) => void;
  onClose: () => void;
}

/**
 * The reference's datepicker: a floating dialog, not a block inside the panel.
 *
 * It carries the eight templates in one column of 130x33 cells, two month grids, the two times under
 * من and إلى with the date beside each, and the two buttons. It is drawn in a portal so the panel's own
 * edge cannot clip it, and it closes on a click outside or Escape.
 */
export function HistoryDatePicker({ from, to, anchor, onRange, onClose }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  // A range, not a day: the two ends are kept apart, each with its own date and time, and the calendar
  // fills whichever end is being set. Before this, both ends were built from one `day`, so every
  // choice collapsed the range back to a single day.
  const [fromDay, setFromDay] = useState<Date>(() => startOfDay(from));
  const [toDay, setToDay] = useState<Date>(() => startOfDay(to));
  const [fromTime, setFromTime] = useState(timeText(from));
  const [toTime, setToTime] = useState(timeText(to));
  /** Which end the next click on the calendar sets; it alternates, so two clicks make a range. */
  const [active, setActive] = useState<'from' | 'to'>('from');
  const [fromDateText, setFromDateText] = useState(() => dateText(from));
  const [toDateText, setToDateText] = useState(() => dateText(to));
  useEffect(() => { setFromDateText(dateText(fromDay)); }, [fromDay]);
  useEffect(() => { setToDateText(dateText(toDay)); }, [toDay]);
  const [month, setMonth] = useState<Date>(() => {
    const p = zoneParts(from);
    return new Date(p.year, p.month - 1, 1);
  });

  // Under the field, or above it when there is no room below. On a phone the dialog is as wide as the
  // screen allows, so the same 678px card would hang off the edge and clip the first field.
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(678, window.innerWidth - 16);
    const height = Math.min(479, window.innerHeight - 16);
    const below = r.bottom + 8;
    const wanted = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 8) : below;
    const top = Math.min(wanted, Math.max(8, window.innerHeight - height - 8));
    const left = Math.max(8, Math.min(r.left - 12, window.innerWidth - width - 8));
    setPos({ top, left, width });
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
  // The reference prints "ال" in every cell of its own weekday row; copying it is the point.
  const weekdays = Array.from({ length: 7 }, () => 'ال');

  const commit = () => {
    const [fh, fm] = fromTime.split(':').map(Number);
    const [th, tm] = toTime.split(':').map(Number);
    let start = fromZone(fromDay.getFullYear(), fromDay.getMonth() + 1, fromDay.getDate(), fh || 0, fm || 0);
    let end = fromZone(toDay.getFullYear(), toDay.getMonth() + 1, toDay.getDate(), th || 0, tm || 0);
    // A range that runs backwards is the one thing this dialog must not hand on: swap the ends.
    if (start.getTime() > end.getTime()) [start, end] = [end, start];
    onRange(start, end);
    onClose();
  };

  /**
   * A preset fills the two ends in the dialog, and nothing else: the range is handed on when the
   * operator presses «حدد التاريخ», and «إلغاء» leaves the panel's range as it was.
   */
  const applyPreset = (preset: PresetKey) => {
    const range = presetRange(preset);
    setFromDay(startOfDay(range.from));
    setToDay(startOfDay(range.to));
    setFromTime(timeText(range.from));
    setToTime(timeText(range.to));
    const p = zoneParts(range.from);
    setMonth(new Date(p.year, p.month - 1, 1));
    setActive('from');
  };

  /** A click on a day fills the end being set, and the two ends can never cross. */
  const pickDay = (d: Date) => {
    if (active === 'from') {
      setFromDay(d);
      if (d.getTime() > toDay.getTime()) setToDay(d);
      setActive('to');
      return;
    }
    // A second click before the first one means the operator is drawing the range backwards: the day
    // just clicked becomes the start and the old start becomes the end, so the pair is never one day.
    if (d.getTime() < fromDay.getTime()) {
      setToDay(fromDay);
      setFromDay(d);
    } else {
      setToDay(d);
    }
    setActive('from');
  };

  const grid = (m: Date, side: 'prev' | 'next') => {
    const first = new Date(m.getFullYear(), m.getMonth(), 1);
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const lead = first.getDay();
    const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) cells.push(new Date(m.getFullYear(), m.getMonth(), d));
    return (
      <div className="w-full rounded-[12px] border border-field-line bg-white p-1">
        <div className="mb-1 flex h-[35px] items-center justify-between px-1 text-[16px] font-medium text-ink">
          {side === 'next'
            ? <button type="button" aria-label="next month" onClick={() => setMonth(new Date(m.getFullYear(), m.getMonth() + 1, 1))} className="grid h-[28px] w-[24px] place-items-center text-ink-dim"><ChevronIcon className="size-[20px]" /></button>
            : <span className="size-6" />}
          <span>{new Intl.DateTimeFormat(t.dateLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(m.getFullYear(), m.getMonth(), 1)))}</span>
          {side === 'prev'
            ? <button type="button" aria-label="previous month" onClick={() => setMonth(new Date(m.getFullYear(), m.getMonth() - 1, 1))} className="grid h-[28px] w-[24px] place-items-center text-ink-dim"><ChevronIcon className="size-[20px] rotate-180" /></button>
            : <span className="size-6" />}
        </div>
        <div className="grid grid-cols-7 text-center text-[12px] leading-[26px] text-[#6b7485]">
          {weekdays.map((w, i) => <span key={i}>{w}</span>)}
        </div>
        <div className="grid grid-cols-7 text-center text-[13px] text-[#4c4e61]">
          {cells.map((c, i) => c === null
            ? <span key={i} />
            : (() => {
              const isFrom = sameDay(c, fromDay);
              const isTo = sameDay(c, toDay);
              const inside = c.getTime() > fromDay.getTime() && c.getTime() < toDay.getTime();
              const edge = isFrom || isTo;
              return (
                <button key={i} type="button" onClick={() => pickDay(c)}
                  aria-pressed={edge}
                  className={`mx-auto grid size-8 place-items-center rounded-full ${edge ? 'bg-[#0AA5CA] text-white' : inside ? 'bg-[#E6F6FB] text-ink' : 'text-ink hover:bg-shell-2'}`}>
                  {c.getDate()}
                </button>
              );
            })())}
        </div>
      </div>
    );
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div ref={box} data-history-datepicker style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: pos?.width ?? 678 }}
      className="z-[1400] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-[10px] bg-white shadow-2xl">
      {/* The reference's header: the calendar glyph and the title packed at the start edge, the close beside them. */}
      <div className="flex h-14 items-center gap-2 px-4">
        <CalendarIcon className="size-[18px] text-[#0AA5CA]" />
        <span className="text-[14px] font-medium text-ink">{t.history.apply}</span>
        <button type="button" onClick={onClose} aria-label={t.history.cancel}
          className="ms-auto grid size-[23px] place-items-center rounded-[8px] border border-field-line text-[16px] leading-none text-ink-dim">×</button>
      </div>

      <div className="flex items-stretch" dir="ltr">
        {/* The templates: a grey column on the left edge, 33 high on a 37px pitch. */}
        <div className="flex w-[170px] flex-none flex-col items-end gap-1 bg-[#f3f5f7] p-5 max-md:hidden">
          {PRESETS.map((p) => (
            <button key={p} type="button" onClick={() => applyPreset(p)}
              className="h-[33px] w-[130px] rounded-[10px] px-3 text-end text-[14px] text-ink hover:bg-shell-2">{t.history.presets[p]}</button>
          ))}
        </div>

        <div className="flex-1 px-4 py-3">
          {/* The current month takes the right card, the next one the left card. */}
          <div className="flex items-start gap-2 max-md:w-full max-md:flex-col max-md:items-stretch max-md:gap-2">
            <div className="w-full max-md:order-2 md:w-0 md:flex-1">{grid(months[1], 'next')}</div>
            <div className="w-full max-md:order-1 md:w-0 md:flex-1">{grid(months[0], 'prev')}</div>
          </div>

          {/* من and إلى sit under the two months, each with its own time and date. */}
          <div className="mt-2 flex items-start gap-6 max-md:w-full max-md:flex-col-reverse max-md:items-stretch max-md:gap-2" dir="ltr">
            <label className="flex min-w-0 flex-1 flex-col items-end gap-1 py-2 text-[12px] text-ink-dim">{t.history.to}
              <span className="flex w-full items-center justify-between gap-1.5">
                <span className="flex h-[34px] w-[88px] flex-none items-center rounded-[10px] border border-field-line bg-white">
                  <input type="text" inputMode="numeric" data-history-time="to" value={toTime} onChange={(e) => setToTime(e.target.value)}
                    className="h-[32px] w-full bg-transparent px-3 text-[12px] text-ink" />
                </span>
                <span aria-hidden className="block h-px w-[8px] flex-none bg-line" />
                <span dir="ltr" className="flex h-[34px] w-[112px] flex-none items-center rounded-[10px] border border-field-line bg-white">
                  <input type="text" inputMode="numeric" data-history-date="to" value={toDateText} onChange={(e) => setToDateText(e.target.value)}
                    onBlur={() => { const d = parseDateText(toDateText); if (d) setToDay(d); }}
                    className="h-[32px] w-full bg-transparent px-2 text-center text-[13px] text-ink" />
                </span>
              </span>
            </label>
            <label className="flex min-w-0 flex-1 flex-col items-end gap-1 py-2 text-[12px] text-ink-dim">{t.history.from}
              <span className="flex w-full items-center justify-between gap-1.5">
                <span className="flex h-[34px] w-[88px] flex-none items-center rounded-[10px] border border-field-line bg-white">
                  <input type="text" inputMode="numeric" data-history-time="from" value={fromTime} onChange={(e) => setFromTime(e.target.value)}
                    className="h-[32px] w-full bg-transparent px-3 text-[12px] text-ink" />
                </span>
                <span aria-hidden className="block h-px w-[8px] flex-none bg-line" />
                <span dir="ltr" className="flex h-[34px] w-[112px] flex-none items-center rounded-[10px] border border-field-line bg-white">
                  <input type="text" inputMode="numeric" data-history-date="from" value={fromDateText} onChange={(e) => setFromDateText(e.target.value)}
                    onBlur={() => { const d = parseDateText(fromDateText); if (d) setFromDay(d); }}
                    className="h-[32px] w-full bg-transparent px-2 text-center text-[13px] text-ink" />
                </span>
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* The footer band spans the dialog: the confirm button at the start corner, إلغاء at the end. */}
      <div className="flex items-center justify-between border-t border-field-line px-4 py-4">
        <button type="button" onClick={commit} data-history-apply
          className="h-[34px] rounded-[8px] bg-[#0AA5CA] px-[18px] text-[14px] text-white">{t.history.apply}</button>
        <button type="button" onClick={onClose}
          className="h-[34px] rounded-[8px] border border-[#0AA5CA] bg-white px-[18px] text-[14px] text-[#0AA5CA]">{t.history.cancel}</button>
      </div>
    </div>,
    document.body,
  );
}
