'use client';

import { useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistorySegment, SegmentKind } from '@/lib/history';
import { ChevronIcon, EyeIcon } from '../ui/icons';

/** The card's own colour and glyph, as the reference draws them: start and end grey, parking teal, driving green. */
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

interface Props {
  segments: HistorySegment[];
  selected: number | null;
  onSelect: (index: number) => void;
}

/**
 * The day's records, one card per stretch, drawn the way the reference draws them: a circular badge in
 * the header, the timestamp, the address line with its eye, a grey block of label-and-value rows, and
 * the v-dots row that opens the four rows it hides.
 *
 * Every value is the api's own: the card lays it out and never recomputes a distance, a duration or a
 * top speed. The rows we have no data for - the driver, the engine hours, the address - are a dash,
 * never a zero and never an invented number.
 */
export function HistoryRecords({ segments, selected, onSelect }: Props) {
  const t = useT();
  const [open, setOpen] = useState<number | null>(null);
  const [openH, setOpenH] = useState(0);

  if (segments.length === 0) return null;

  return (
    <div data-history-records style={{ height: openH > 0 ? openH : 106 }}
      className="mt-1 flex shrink-0 flex-col gap-2 overflow-y-auto px-3 pb-3 pt-2 pe-2">
      {segments.map((s) => {
        const look = LOOK[s.kind];
        const title = t.history.kinds[s.kind];
        const expanded = open === s.index;
        return (
          <div key={s.index} data-history-record={s.index} onClick={() => onSelect(s.index)}
            className={`flex w-full cursor-pointer gap-2 rounded-[12px] border border-line p-2 text-start ${selected === s.index ? 'bg-[#F3F5F7]' : ''}`}>
            {/* The timeline: a dot per record, the station number between them, joined by a hairline. */}
            <div className="flex w-3 flex-none flex-col items-center pt-1">
              <span className="size-[7px] rounded-full bg-[#0AA5CA]" />
              <span className="w-px flex-1 bg-[#0AA5CA]" />
              {/* The start of the trip carries no station number, the way the reference draws it: the
                  first numbered station is the first stretch after it, and the pin on the map says 1. */}
              {s.kind === 'start' ? <span className="h-4" /> : (
                <span data-history-badge className="grid size-4 place-items-center rounded-[4px] bg-[#0AA5CA] text-[9px] font-semibold text-white">{s.index}</span>
              )}
              <span className="w-px flex-1 bg-[#0AA5CA]" />
              <span className="size-[7px] rounded-full bg-[#0AA5CA]" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex w-full items-center gap-2 text-start">
                <span className="grid size-[22px] flex-none place-items-center rounded-full text-[12px] font-medium text-white" style={{ background: look.bg }}>{look.glyph}</span>
                <span className="truncate text-[12px] font-medium text-ink">{title}</span>
              </div>

              <div className="mt-1 text-[12px] text-ink" dir="ltr">
                <span style={{ unicodeBidi: 'isolate' }}>
                  {s.startedAt === s.endedAt ? `${date(s.startedAt)} ${clock(s.startedAt)}` : `${date(s.startedAt)} ${clock(s.startedAt)}`}
                </span>
              </div>

              {/* The address line: the reference shows the reverse-geocoded address with an eye that opens
                  the point in Google Maps. We have no geocoder in production, so the address is a dash. */}
              <div className="mt-0.5 flex w-full items-center gap-1 text-start text-[12px] text-[#8491A3]">
                <EyeIcon className="size-3 flex-none" />
                <span className="truncate">{'—'}</span>
              </div>

              <div className="mt-1 rounded-[10px] bg-[#F3F5F7] px-2 py-1">
                <dl className="grid grid-cols-2 gap-x-2 text-[12px] leading-6">
                  <dt className="font-medium text-[#30313D]">{t.history.driver}</dt>
                  <dd className="text-end text-[#30313D]">{'—'}</dd>
                  <dt className="font-medium text-[#30313D]">{t.history.distance}</dt>
                  <dd className="text-end text-[#30313D]">{`${(s.distanceM / 1000).toFixed(2)} ${t.history.kmUnit}`}</dd>
                  {expanded && (
                    <>
                      <dt className="font-medium text-[#30313D]">{t.history.moving}</dt>
                      <dd className="text-end text-[#30313D]">{duration(s.movingSec, t)}</dd>
                      <dt className="font-medium text-[#30313D]">{t.history.stopped}</dt>
                      <dd className="text-end text-[#30313D]">{duration(s.stoppedSec, t)}</dd>
                      <dt className="font-medium text-[#30313D]">{t.history.maxSpeed}</dt>
                      <dd className="text-end text-[#30313D]">{`${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}`}</dd>
                      <dt className="font-medium text-[#30313D]">{t.widgets.engineHours}</dt>
                      <dd className="text-end text-[#30313D]">{'—'}</dd>
                    </>
                  )}
                </dl>
              </div>

              {/* The reference draws this row with a v-dots icon and its rows never open; ours opens them. */}
              <button type="button" onClick={(e) => {
                e.stopPropagation();
                const next = expanded ? null : s.index;
                setOpen(next);
                setOpenH(0);
                // An opened card is taller than the 106px window: the window grows to the card so the
                // whole card is readable, and returns to the reference's 106 when it closes.
                if (next !== null) {
                  const card = (e.currentTarget as HTMLElement).closest('[data-history-record]') as HTMLElement | null;
                  requestAnimationFrame(() => {
                    if (!card) return;
                    // The window may only grow as far as the panel has room: past that the panel's own
                    // edge would cut the card, which is the defect this is here to remove.
                    const panel = card.closest('[data-history-panel]') as HTMLElement | null;
                    const room = panel ? panel.getBoundingClientRect().bottom - card.getBoundingClientRect().top - 8 : 1e9;
                    setOpenH(Math.max(106, Math.min(Math.round(card.getBoundingClientRect().height), Math.round(room))));
                    // Once the window has grown, put the card's own top at the window's top.
                    requestAnimationFrame(() => {
                      const list = card.closest('[data-history-records]') as HTMLElement | null;
                      if (list) list.scrollTop = card.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
                    });
                  });
                }
                // The window is 106 high: an expanded card has to be scrolled so it reads whole.
                if (next !== null) {
                  const card = (e.currentTarget as HTMLElement).closest('[data-history-record]') as HTMLElement | null;
                  requestAnimationFrame(() => card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
                }
              }} data-history-expander={s.index}
                aria-expanded={expanded} aria-label={t.history.expand}
                className="mt-1 grid w-full place-items-center text-[#6B7485]">
                <ChevronIcon className={`size-4 ${expanded ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
