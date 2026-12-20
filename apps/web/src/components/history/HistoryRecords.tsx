'use client';

import { useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistorySegment, SegmentKind } from '@/lib/history';
import { EyeIcon } from '../ui/icons';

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
  return t.history.cardDuration(Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60);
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
  // No accordion: the reference lets two cards stand open at once, each keeping its own block.
  const [open, setOpen] = useState<number[]>([]);
  // The start and the end cards carry the whole route's length, as the reference does, not their own 0.
  const routeM = segments.reduce((sum, seg) => sum + seg.distanceM, 0);

  if (segments.length === 0) return null;

  return (
    <div data-history-records
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto ps-3 pe-2 pb-3 pt-2">
      {segments.map((s) => {
        const look = LOOK[s.kind];
        const title = t.history.kinds[s.kind];
        const expanded = open.includes(s.index);
        return (
          <div key={s.index} data-history-record={s.index} onClick={() => onSelect(s.index)}
            className={`relative flex w-[304px] shrink-0 cursor-pointer flex-col rounded-[12px] border border-field-line p-2 text-start ${selected === s.index ? 'bg-field' : ''}`}>
            {/* The content is the reference's 58: a 22px header row and two 18px lines under it, no gap. */}
            {/* No inset: the reference lays the card's content across its whole inner width and lets the
                timeline sit over the start edge, so the badge, the title and the rows line up with it. */}
            <div className="pe-[31px]">
              <div className="flex h-[22px] items-center gap-2 text-start">
                <span className="grid size-[22px] flex-none place-items-center rounded-full text-[12px] font-medium text-white" style={{ background: look.bg }}>{look.glyph}</span>
                <span className="truncate text-[12px] font-medium leading-[18px] text-ink">{title}</span>
              </div>

              <div className="h-[18px] text-end text-[12px] leading-[18px] text-ink" dir="ltr">
                <span style={{ unicodeBidi: 'isolate' }}>{`${clock(s.startedAt)} ${date(s.startedAt)}`}</span>
              </div>

              {/* The address line: the reference shows the reverse-geocoded address with an eye that opens
                  the point in Google Maps. We have no geocoder in production, so the address is a dash. Only
                  the start and the end cards carry it here; a span card carries one under each of its ends. */}
              {(s.kind === 'start' || s.kind === 'end') && (
                <div className="flex h-[18px] items-center gap-1 text-[12px] leading-[18px] text-[#8491A3]">
                  <span className="truncate">{'—'}</span>
                  <EyeIcon className="size-3 flex-none" />
                </div>
              )}
            </div>

            {/* The grey block is the reference's 98: 12 padding at the top, 4 at the foot, two 27px meta
                rows and the 28px dots row that is its third row, not something under it. The four rows
                it hides are 4 x 27 = 108, which is exactly how much the card grows. */}
            <div className="mt-2 w-[286px] rounded-[10px] bg-field px-3 pb-1 pt-3">
              <dl className="w-[262px] text-[12px]">
                {(() => {
                  // The reference's card carries the span's two ends above the driver line, so a parking or a
                  // driving record reads as a span without being opened: parking shows the stop's start and end
                  // and the speed it stood at, driving shows the drive's start and end and its top speed, and
                  // each end carries its own address line with the eye. The start and the end cards carry no
                  // span, only the driver and the whole route's length.
                  const stamp = (ms: number) => `${clock(ms)} ${date(ms)}`;
                  type Item = { label?: string; value?: string; ltr?: boolean; addr?: boolean };
                  const items: Item[] = [];
                  if (s.kind === 'parking') {
                    items.push({ label: t.history.parkingStart, value: stamp(s.startedAt), ltr: true }, { addr: true });
                    items.push({ label: t.history.parkingEnd, value: stamp(s.endedAt), ltr: true }, { addr: true });
                  }
                  if (s.kind === 'driving') {
                    items.push({ label: t.history.driveStart, value: stamp(s.startedAt), ltr: true }, { addr: true });
                    items.push({ label: t.history.driveEnd, value: stamp(s.endedAt), ltr: true }, { addr: true });
                  }
                  items.push({ label: t.history.driver, value: '\u2014' });
                  if (s.kind === 'parking') items.push({ label: t.history.speed, value: `${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}`, ltr: true });
                  if (s.kind === 'driving') items.push({ label: t.history.maxSpeed, value: `${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}`, ltr: true });
                  if (s.kind === 'start' || s.kind === 'end') {
                    items.push({ label: t.history.distance, value: `${(routeM / 1000).toFixed(2)} ${t.history.kmUnit}` });
                  }
                  if (expanded) {
                    items.push({ label: t.history.moving, value: duration(s.movingSec, t) });
                    items.push({ label: t.history.stopped, value: duration(s.stoppedSec, t) });
                    items.push({ label: t.history.distance, value: `${(s.distanceM / 1000).toFixed(2)} ${t.history.kmUnit}` });
                    items.push({ label: t.widgets.engineHours, value: '\u2014' });
                  }
                  return items.map((r, i) => r.addr ? (
                    <div key={i} className="flex h-[18px] items-center gap-1 text-[12px] leading-[18px] text-[#8491A3]">
                      <span className="truncate">{String.fromCharCode(8212)}</span>
                      <EyeIcon className="size-3 flex-none" />
                    </div>
                  ) : (
                    <div key={i} className={`flex h-[27px] items-center justify-between ${i < items.length - 1 ? 'border-b border-[#EEF1F4]' : ''}`}>
                      <dt className="font-medium text-ink">{`${r.label}:`}</dt>
                      <dd className="text-ink" dir={r.ltr ? 'ltr' : undefined} style={r.ltr ? { unicodeBidi: 'isolate' } : undefined}>{r.value}</dd>
                    </div>
                  ));
                })()}
              </dl>

              {/* The reference's own v-dots row, 28 tall, its 16px glyph centred and 8 above the foot. */}
              <button type="button" onClick={(e) => {
                e.stopPropagation();
                setOpen((cur) => (cur.includes(s.index) ? cur.filter((i) => i !== s.index) : [...cur, s.index]));
              }} data-history-expander={s.index}
                aria-expanded={expanded} aria-label={t.history.expand}
                className="grid h-[28px] w-[262px] place-items-center text-muted">
                {/* The reference's glyph is three dots in a row, not stacked. */}
                <svg viewBox="0 0 16 16" fill="currentColor" className="size-4" aria-hidden>
                  <circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" />
                </svg>
              </button>
            </div>

            {/* The timeline runs the card's whole height at its start edge, as the reference draws it: a
                dot, a hairline, the station number, a hairline and a dot. The start carries no number. */}
            <div className="pointer-events-none absolute inset-y-2 end-[13px] flex w-3 flex-col items-center pt-1">
              <span className="size-[9px] rounded-full bg-[#0AA5CA]" />
              <span className="w-px flex-1 bg-[#0AA5CA]" />
              {s.kind === 'start' ? <span className="h-4" /> : (
                <span data-history-badge className="grid size-[14px] place-items-center rounded-[4px] border border-[#0AA5CA] bg-shell text-[8px] font-semibold text-[#0AA5CA]">{s.index}</span>
              )}
              <span className="w-px flex-1 bg-[#0AA5CA]" />
              <span className="size-[9px] rounded-full bg-[#0AA5CA]" />
            </div>
          </div>
        );
      })}
    </div>
  );
}
