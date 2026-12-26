'use client';
/**
 * The reference's period calendar, measured off their open popover on 2026-12-21: 678x356 of
 * content under a 56px header and over a 67px footer, a 170px preset column on the physical left,
 * two 234x231 month boxes holding 32px cells, and the from/to row with its two time fields.
 */
import { useMemo, useRef, useState } from 'react';
import { APP_TIME_ZONE, zoneParts } from '@/lib/time-zone';
import { ChevronIcon, CloseIcon } from '@/components/ui/icons';
import { T } from './injaz-ui';
import { useLang, useT } from '@/lib/i18n';

const pad = (n: number) => String(n).padStart(2, '0');
const atMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const shown = (d: Date) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
const readDate = (v: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const readTime = (v: string) => { const m = /T(\d{2}:\d{2})/.exec(v); return m ? m[1] : '00:00'; };
const stamp = (d: Date, time: string) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '00:00'}`;

const CELL = 32;
const MONTH_W = 234;
const MONTH_H = 231;

function CalendarGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

export function PeriodCalendar({ anchor, from, to, onClose, onConfirm }: {
  anchor: { left: number; top: number };
  from: string;
  to: string;
  onClose: () => void;
  onConfirm: (from: string, to: string) => void;
}) {
  const r = useT().reports.form;
  const { lang } = useLang();
  const [start, setStart] = useState<Date | null>(() => readDate(from));
  const [end, setEnd] = useState<Date | null>(() => readDate(to));
  const [fromTime, setFromTime] = useState(() => readTime(from));
  const [toTime, setToTime] = useState(() => readTime(to));
  const [cursor, setCursor] = useState<Date>(() => {
    const p = zoneParts(new Date());
    const d = readDate(from) ?? new Date(p.year, p.month - 1, p.day);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [picked, setPicked] = useState(0);
  const [timeList, setTimeList] = useState<null | 'from' | 'to'>(null);
  const ref = useRef<HTMLDivElement>(null);


  // The platform's today, as a local Date carrying Riyadh's year, month and day: the calendar works
  // in calendar days, and every value it hands back is a wall-clock string on that clock.
  const today = useMemo(() => {
    const p = zoneParts(new Date());
    return new Date(p.year, p.month - 1, p.day);
  }, []);
  const presets = useMemo(() => {
    const t = today;
    const weekStart = addDays(t, -t.getDay());
    const monthStart = new Date(t.getFullYear(), t.getMonth(), 1);
    const lastMonthStart = new Date(t.getFullYear(), t.getMonth() - 1, 1);
    return [
      { label: r.presets[0], a: t, b: t },
      { label: r.presets[1], a: addDays(t, -1), b: addDays(t, -1) },
      { label: r.presets[2], a: addDays(t, -2), b: addDays(t, -2) },
      { label: r.presets[3], a: addDays(t, -3), b: addDays(t, -3) },
      { label: r.presets[4], a: weekStart, b: t },
      { label: r.presets[5], a: addDays(weekStart, -7), b: addDays(weekStart, -1) },
      { label: r.presets[6], a: monthStart, b: t },
      { label: r.presets[7], a: lastMonthStart, b: new Date(t.getFullYear(), t.getMonth(), 0) },
    ];
  }, [today, r.presets]);

  // The month a cursor points at, as a name. The cursor holds the platform's wall-clock month in its
  // local fields, so the label is built from those fields at UTC midnight and read back in UTC: any
  // device zone would otherwise shift a midnight date into the month before it.
  const monthName = (d: Date) => {
    const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1));
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'long', timeZone: 'UTC' }).format(utc);
  };

  const pick = (day: Date) => {
    setTimeList(null);
    if (!start || (start && end)) { setStart(day); setEnd(null); setPicked(1); return; }
    if (day < start) { setStart(day); setEnd(null); setPicked(1); return; }
    setEnd(day); setPicked(2);
  };

  const grid = (month: Date) => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const lead = first.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells: { date: Date; offset: boolean }[] = [];
    for (let i = 0; i < lead; i++) cells.push({ date: addDays(first, i - lead), offset: true });
    for (let i = 0; i < days; i++) cells.push({ date: addDays(first, i), offset: false });
    while (cells.length % 7) cells.push({ date: addDays(cells[cells.length - 1].date, 1), offset: true });
    return cells;
  };

  const month = (m: Date, showPrev: boolean, showNext: boolean) => (
    <div style={{ width: MONTH_W, height: MONTH_H, border: `1px solid ${T.line}`, borderRadius: 12, padding: 4, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: T.white }}>
      <div style={{ height: 35, display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingInline: 4 }}>
        <button type="button" onClick={() => showPrev && setCursor(new Date(m.getFullYear(), m.getMonth() - 1, 1))} disabled={!showPrev}
          style={{ width: 25, height: 28, display: 'grid', placeItems: 'center', border: 'none', background: 'none', color: showPrev ? T.ink : T.placeholder, cursor: showPrev ? 'pointer' : 'default', opacity: showPrev ? 1 : 0.5 }}>
          <ChevronIcon className="size-2.5" />
        </button>
        <span style={{ fontSize: 16, fontWeight: 500, color: T.ink, whiteSpace: 'nowrap' }}>{monthName(m)} {m.getFullYear()}</span>
        <button type="button" onClick={() => showNext && setCursor(new Date(m.getFullYear(), m.getMonth() + 1, 1))} disabled={!showNext}
          style={{ width: 25, height: 28, display: 'grid', placeItems: 'center', border: 'none', background: 'none', color: showNext ? T.ink : T.placeholder, cursor: showNext ? 'pointer' : 'default', opacity: showNext ? 1 : 0.5 }}>
          <ChevronIcon className="size-2.5 rotate-180" />
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(7, ${CELL}px)`, height: 26 }}>
        {r.dayInitials.map((d, i) => (
          <span key={i} style={{ display: 'grid', placeItems: 'center', height: 26, fontSize: 12, fontWeight: 500, color: T.dim }}>{d}</span>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(7, ${CELL}px)`, gridAutoRows: CELL }}>
        {grid(m).map(({ date, offset }, i) => {
          const isStart = !!start && sameDay(date, start);
          const isEnd = !!end && sameDay(date, end);
          const between = !!start && !!end && date > start && date < end;
          const filled = isStart || isEnd;
          return (
            <button type="button" key={i} onClick={() => !offset && pick(date)} disabled={offset}
              style={{
                width: CELL, height: CELL, padding: 0, border: 'none', cursor: offset ? 'default' : 'pointer',
                display: 'grid', placeItems: 'center', fontFamily: T.font, fontSize: 13, fontWeight: 500,
                background: between ? 'var(--rp-range)' : 'transparent',
                borderRadius: between ? 0 : '50%',
                color: offset ? T.placeholder : filled ? T.white : T.ink,
              }}>
              <span style={{
                display: 'grid', placeItems: 'center', width: CELL, height: CELL, borderRadius: '50%',
                background: filled ? T.accent : 'transparent', color: filled ? T.white : 'inherit',
              }}>{date.getDate()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const TIMES = useMemo(() => {
    const out: string[] = [];
    for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m += 5) out.push(`${pad(h)}:${pad(m)}`);
    return out;
  }, []);

  const timeField = (which: 'from' | 'to', label: string, day: Date | null, value: string, setValue: (v: string) => void) => (
    <div style={{ flex: 1, minWidth: 0, paddingBlock: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.ink, height: 18 }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 34 }}>
        <div style={{ width: 120, height: 32, display: 'grid', placeItems: 'center', borderRadius: 10, border: `1px solid ${T.line}`, background: T.field, fontSize: 13, fontWeight: 500, color: T.ink }}>
          {day ? shown(day) : '\u2014'}
        </div>
        <div style={{ position: 'relative' }}>
          <input value={value} dir="ltr"
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => setTimeList(which)}
            onClick={() => setTimeList(which)}
            onBlur={(e) => { const v = e.target.value.trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) setValue('00:00'); }}
            placeholder="00:00"
            style={{ width: 88, height: 32, borderRadius: 10, border: `1px solid ${timeList === which ? T.accent : T.line}`, background: T.white, fontFamily: T.font, fontSize: 12, fontWeight: 500, color: T.ink, textAlign: 'left', outline: 'none', padding: '0 12px 3px' }} />
          {timeList === which && (
            <div style={{ position: 'absolute', bottom: 36, left: 0, width: 75, maxHeight: 300, overflowY: 'auto', background: T.white, borderRadius: 10, boxShadow: '0 2px 9px rgba(0,0,0,0.25), 0 15px 35px rgba(60,66,87,0.16), 0 5px 15px rgba(0,0,0,0.08)', zIndex: 75 }}>
              {TIMES.map((time) => (
                <div key={time} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setValue(time); setTimeList(null); }}
                  style={{ height: 28, display: 'flex', alignItems: 'center', padding: '4px 20px 4px 12px', fontSize: 13, fontWeight: 400, color: T.ink, cursor: 'pointer', fontFamily: T.font }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = T.field; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>{time}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const left = Math.max(8, Math.min(anchor.left, (typeof window !== 'undefined' ? window.innerWidth : 1400) - 678 - 8));
  const top = anchor.top;

  return (
    <>
    <div onMouseDown={onClose} style={{ position: 'fixed', inset: 0, zIndex: 69 }} />
    <div ref={ref} role="dialog" aria-label={r.selectDate}
      style={{ position: 'fixed', left, top, width: 678, background: T.white, borderRadius: 10, boxShadow: '0 2px 9px rgba(0,0,0,0.25), 0 15px 35px rgba(60,66,87,0.16), 0 5px 15px rgba(0,0,0,0.08)', zIndex: 70, fontFamily: T.font }}>
      <div style={{ height: 56, display: 'flex', alignItems: 'center', gap: 8, paddingInline: 16, borderBottom: `1px solid ${T.line}`, fontSize: 14, fontWeight: 500, color: T.ink }}>
        <span style={{ display: 'inline-flex', color: T.accent }}><CalendarGlyph /></span>
        <span>{r.selectDate}</span>
        <button type="button" onClick={onClose} aria-label={r.cancel}
          style={{ marginInlineStart: 'auto', display: 'inline-flex', width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: '50%', border: `1px solid ${T.line}`, background: 'none', color: T.dim }}>
          <CloseIcon className="size-2.5" />
        </button>
      </div>

      <div style={{ position: 'relative', height: 356, paddingLeft: 170 }}>
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 170, background: T.field, padding: 20, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {presets.map((p, i) => {
            const active = !!start && !!end && sameDay(p.a, start) && sameDay(p.b, end);
            return (
              <button type="button" key={p.label} onClick={() => { setStart(p.a); setEnd(p.b); setPicked(2); setCursor(new Date(p.a.getFullYear(), p.a.getMonth(), 1)); }}
                style={{
                  height: 33, flexShrink: 0, display: 'flex', alignItems: 'center', paddingInline: 12, borderRadius: 10,
                  border: `1px solid ${active ? T.accent : 'transparent'}`, background: active ? T.accent : 'transparent',
                  color: active ? T.white : T.ink, fontFamily: T.font, fontSize: 14, fontWeight: 400, cursor: 'pointer', whiteSpace: 'nowrap',
                }}>{p.label}</button>
            );
          })}
        </div>

        <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {month(cursor, false, true)}
            {month(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1), true, false)}
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', height: 70 }}>
            {timeField('from', r.fromLabel, start, fromTime, setFromTime)}
            <span style={{ width: 9, height: 1, background: '#AAB3C0', marginTop: 19, flexShrink: 0 }} />
            {timeField('to', r.toLabel, end, toTime, setToTime)}
          </div>
        </div>
      </div>

      <div style={{ height: 67, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 16, borderTop: `1px solid ${T.line}` }}>
        <button type="button" onClick={onClose}
          style={{ height: 34, paddingInline: 12, borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontFamily: T.font, fontSize: 14, cursor: 'pointer' }}>{r.cancel}</button>
        <button type="button" disabled={!start}
          onClick={() => { if (start) { onConfirm(stamp(start, fromTime), stamp(end ?? start, toTime)); onClose(); } }}
          style={{ height: 34, paddingInline: 12, borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: '#fff', fontFamily: T.font, fontSize: 14, cursor: start ? 'pointer' : 'default', opacity: start ? 1 : 0.6 }}>{r.selectDate}</button>
      </div>
      {/* `picked` only drives the button's label in the reference; kept so the state matches theirs. */}
      <span hidden>{picked}</span>
    </div>
    </>
  );
}
