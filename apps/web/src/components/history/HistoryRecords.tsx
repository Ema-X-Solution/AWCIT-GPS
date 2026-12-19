'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistorySegment, SegmentKind } from '@/lib/history';
import { CarIcon, ChevronIcon, ClockIcon, EyeIcon } from '../ui/icons';

/** The card's own colour and glyph, as the platform draws them: start and end grey, parking brand, driving green. */
const LOOK: Record<SegmentKind, { bg: string; glyph: string }> = {
  start: { bg: '#AAB3C0', glyph: '↓' },
  parking: { bg: '#0AA5CA', glyph: 'P' },
  driving: { bg: '#00AD5C', glyph: 'D' },
  end: { bg: '#AAB3C0', glyph: '⚑' },
};

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

function duration(sec: number, t: ReturnType<typeof useT>) {
  return t.widgets.duration(Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60);
}

/** The room the records window aims for, in pixels; it is rounded down to whole cards. */
const ROOM = 220;

interface Props {
  segments: HistorySegment[];
  selected: number | null;
  onSelect: (index: number) => void;
}

/**
 * The day's records, one card per stretch, with the station number on the timeline beside each card -
 * the same number the map pin carries.
 *
 * Every value is the api's own: the card lays it out and never recomputes a distance, a duration or a
 * top speed. The rows we have no data for - the driver, the engine hours, the address - are a dash,
 * never a zero and never an invented number.
 */
export function HistoryRecords({ segments, selected, onSelect }: Props) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);

  // The list is a window, so its height is a whole number of cards: a card cut by the window's own
  // edge reads the same as a card cut by the dock. Measured from the first card, because the card's
  // height follows its text.
  useLayoutEffect(() => {
    const first = list.current?.firstElementChild as HTMLElement | null;
    if (!first) return;
    const gap = 8;
    const next = Math.round(first.getBoundingClientRect().height) + gap;
    if (next > 0 && next !== step) setStep(next);
  }, [segments, step]);

  if (segments.length === 0) return null;
  const winH = step > 0 ? step * Math.max(1, Math.floor(ROOM / step)) : ROOM;

  return (
    <div ref={list} data-history-records style={{ height: winH }}
      className="mt-1 flex shrink-0 flex-col gap-2 overflow-y-auto pe-1">
      {segments.map((s) => {
        const look = LOOK[s.kind];
        const title = t.history.kinds[s.kind];
        return (
          <button key={s.index} type="button" onClick={() => onSelect(s.index)} data-history-record={s.index}
            className={`flex w-full gap-2 rounded-[12px] border p-2 text-start ${selected === s.index ? 'border-[#0AA5CA] bg-shell-2' : 'border-line'}`}>
            {/* The timeline: a dot per record and the station number between them. */}
            <div className="flex flex-none flex-col items-center gap-1 pt-1">
              <span className="size-2 rounded-full bg-[#0AA5CA]" />
              {/* The start of the trip carries no station number, the way the reference draws it: the
                  first numbered station is the first stretch after it, and the pin on the map says 1. */}
              {s.kind === 'start' ? <span className="h-5" /> : (
                <span data-history-badge className="grid size-5 place-items-center rounded-[6px] border border-[#0AA5CA] text-[10px] font-semibold text-[#0AA5CA]">{s.index}</span>
              )}
              <span className="size-2 rounded-full bg-[#0AA5CA]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="grid size-[22px] flex-none place-items-center rounded-full text-[11px] font-semibold text-white" style={{ background: look.bg }}>{look.glyph}</span>
                <span className="truncate text-[12px] font-medium text-ink">{title}</span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-dim">
                {/* The range is isolated: a Latin pair of times inside an Arabic line would otherwise be
                    reordered by the bidi algorithm and read end-first. */}
                <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                  {s.startedAt === s.endedAt ? `${clock(s.startedAt)} ${date(s.startedAt)}` : `${clock(s.startedAt)} – ${clock(s.endedAt)} ${date(s.startedAt)}`}
                </span>
                <EyeIcon className="size-3.5 flex-none" />
                <span className="truncate">{'—'}</span>
              </div>
              <dl className="mt-1 grid grid-cols-2 gap-x-2 text-[12px]">
                <dt className="text-ink-dim">{t.history.distance}</dt>
                <dd className="text-end text-ink">{`${(s.distanceM / 1000).toFixed(2)} ${t.trips.km}`}</dd>
                <dt className="text-ink-dim">{t.history.maxSpeed}</dt>
                <dd className="text-end text-ink">{`${Math.round(s.maxSpeedKmh)} ${t.vehicle.kmh}`}</dd>
                {s.kind === 'parking'
                  ? <><dt className="text-ink-dim">{t.history.stopped}</dt><dd className="text-end text-ink">{duration(s.stoppedSec, t)}</dd></>
                  : <><dt className="text-ink-dim">{t.history.moving}</dt><dd className="text-end text-ink">{duration(s.movingSec, t)}</dd></>}
                <dt className="text-ink-dim">{t.widgets.engineHours}</dt>
                <dd className="text-end text-ink">—</dd>
              </dl>
            </div>
          </button>
        );
      })}
    </div>
  );
}
