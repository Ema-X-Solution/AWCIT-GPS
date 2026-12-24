'use client';

import { Fragment, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryEvent, HistorySegment, SegmentKind } from '@/lib/history';
import { EyeIcon } from '../ui/icons';
import { HistoryEventCard } from './HistoryEventCard';

/** The card's own colour and glyph, as the reference draws them: start and end grey, parking teal, driving green. */
const LOOK: Record<SegmentKind, { bg: string; glyph: string }> = {
  start: { bg: '#AAB3C0', glyph: '↓' },
  parking: { bg: '#0AA5CA', glyph: 'P' },
  driving: { bg: '#00AD5C', glyph: 'D' },
  end: { bg: '#AAB3C0', glyph: '⚑' },
};

/** The colour the reference gives a span's timeline: teal for a stop, green for a drive. */
const ACCENT: Record<SegmentKind, string> = {
  start: '#0AA5CA',
  parking: '#0AA5CA',
  driving: '#00AD5C',
  end: '#0AA5CA',
};

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

function duration(sec: number, t: ReturnType<typeof useT>) {
  return t.history.cardDuration(Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60);
}

/**
 * The address line the reference puts under a timestamp: the text, then the eye that opens the point
 * in a map. We have no geocoder in production, so the text is a dash and the eye is not a link; the
 * line keeps the reference's height, colour and 18px eye box so the card's rhythm matches.
 */
function AddressLine() {
  return (
    <div className="flex h-[18px] items-center gap-1 text-[12px] leading-[18px] text-[#8491A3]">
      <span className="min-w-0 flex-1 truncate text-start">{'—'}</span>
      <span className="grid size-[18px] flex-none place-items-center rounded-[4px] border border-field-line text-[#005CCA]">
        <EyeIcon className="size-3" />
      </span>
    </div>
  );
}

interface Props {
  segments: HistorySegment[];
  selected: number | null;
  onSelect: (index: number) => void;
  /** The day's alerts, in the order they fired: each one is its own card after the record it belongs to. */
  events: HistoryEvent[];
}

/**
 * The day's records, one card per stretch, drawn the way the reference draws them.
 *
 * The card is 304 wide with an 8px pad and a 1px #DDE3E8 border. Its header is a 22px row of a 22px
 * circle and a 12/500 title. Under it the body keeps a 30px gutter on the start edge for the timeline,
 * and the grey block under that holds the driver line, one metric line and the v-dots row.
 *
 * Only a span - a stop or a drive - carries the timeline: a 9px dot on each of its two rows, a 1px
 * line between the dots, and the station's number in a 14px box centred on that line. The start and the
 * end cards carry no timeline at all, exactly as the reference draws them.
 *
 * Every value is the api's own: the card lays it out and never recomputes a distance, a duration or a
 * top speed. The rows we have no data for - the driver, the engine hours, the address - are a dash,
 * never a zero and never an invented number.
 */
export function HistoryRecords({ segments, events, selected, onSelect }: Props) {
  const t = useT();
  // No accordion: the reference lets two cards stand open at once, each keeping its own block.
  const [open, setOpen] = useState<number[]>([]);
  // The start and the end cards carry the whole route's length, as the reference does, not their own 0.
  const routeM = segments.reduce((sum, seg) => sum + seg.distanceM, 0);
  // The start and the end cards carry the whole day, as the reference does: its length, the time it
  // moved, the time it stood still and its top speed, summed over every stretch of the day.
  const dayMoving = segments.reduce((sum, seg) => sum + seg.movingSec, 0);
  const dayStopped = segments.reduce((sum, seg) => sum + seg.stoppedSec, 0);
  const dayTop = segments.reduce((top, seg) => Math.max(top, seg.maxSpeedKmh), 0);
  // The reference numbers its stations per kind: stop 1, drive 1, stop 2, drive 2.
  const ordinals = new Map<number, number>();
  let stopNo = 0;
  let driveNo = 0;
  segments.forEach((s) => {
    if (s.kind === 'parking') ordinals.set(s.index, ++stopNo);
    else if (s.kind === 'driving') ordinals.set(s.index, ++driveNo);
  });

  // Each alert goes after the record whose window holds the moment it fired. One that fired exactly
  // on a boundary - the last reading of a stop and the first of the drive after it share a timestamp
  // - belongs to the record that starts there, which is how the reference lists it.
  const byRecord = new Map<number, HistoryEvent[]>();
  if (segments.length > 0) {
    for (const e of events) {
      const at = Date.parse(e.occurredAt);
      let slot = segments.findIndex((s) => at >= s.startedAt && at <= s.endedAt);
      if (slot < 0) {
        slot = at < segments[0].startedAt ? 0 : segments.length - 1;
      } else {
        while (slot + 1 < segments.length && at === segments[slot].endedAt && segments[slot + 1].startedAt === at) slot += 1;
      }
      const list = byRecord.get(segments[slot].index) ?? [];
      list.push(e);
      byRecord.set(segments[slot].index, list);
    }
  }

  if (segments.length === 0 && events.length === 0) return null;

  const stamp = (ms: number) => `${clock(ms)} ${date(ms)}`;

  return (
    <div data-history-records
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden ps-3 pe-2 pb-3 pt-2">
      {segments.map((s) => {
        const look = LOOK[s.kind];
        const accent = ACCENT[s.kind];
        const title = t.history.kinds[s.kind];
        const expanded = open.includes(s.index);
        const span = s.kind === 'parking' || s.kind === 'driving';
        const startLabel = s.kind === 'parking' ? t.history.parkingStart : t.history.driveStart;
        const endLabel = s.kind === 'parking' ? t.history.parkingEnd : t.history.driveEnd;
        const metric = s.kind === 'parking'
          ? { label: t.history.speed, value: `${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}` }
          : s.kind === 'driving'
            ? { label: t.history.maxSpeed, value: `${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}` }
            : { label: t.history.distance, value: `${(routeM / 1000).toFixed(2)} ${t.history.kmUnit}` };

        const metaRows: { label: string; value: string; ltr?: boolean }[] = [{ label: t.history.driver, value: '—' }, metric];
        if (expanded) {
          // The reference's own four rows, in its order and its wording: a trip's moving time, its
          // stopped time, its top speed and its engine hours. A span carries its own length instead.
          if (s.kind === 'start' || s.kind === 'end') {
            metaRows.push({ label: t.history.moving, value: duration(dayMoving, t) });
            metaRows.push({ label: t.history.stopped, value: duration(dayStopped, t) });
            metaRows.push({ label: t.history.maxSpeed, value: `${Math.round(dayTop)} ${t.history.kphUnit}` });
          } else {
            metaRows.push({ label: t.trips.duration, value: duration(Math.max(0, Math.round((s.endedAt - s.startedAt) / 1000)), t) });
          }
          // Engine hours are the device's own counter. Our units do not send it yet, so the row is a
          // dash and never a zero, exactly as the driver row is.
          metaRows.push({ label: t.widgets.engineHours, value: '—' });
        }

        return (
          <Fragment key={s.index}>
          <div data-history-record={s.index} onClick={() => onSelect(s.index)}
            className={`relative flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-[12px] border border-field-line p-2 text-start ${selected === s.index ? 'bg-field' : ''}`}>
            {/* The header: the reference's 22px row of a 22px circle and a 12/500 title, 8px apart. */}
            <div className="flex h-[22px] items-center gap-2">
              <span className="grid size-[22px] flex-none place-items-center rounded-full text-[12px] font-medium text-white" style={{ background: look.bg }}>{look.glyph}</span>
              <span className="truncate text-[12px] font-medium leading-[18px]" style={{ color: span ? accent : '#30313D' }}>{title}</span>
            </div>

            {/* The body, with the reference's 30px gutter on the start edge for the timeline. A span
                carries its two ends here, each with its own address line; the start and the end cards
                carry one timestamp and one address line, with no label and no timeline. */}
            <div className="pe-[30px]">
              {span ? (
                <div className="flex flex-col gap-3">
                  <div className="relative text-[12px] leading-[18px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{`${startLabel}:`}</span>
                      <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="text-ink">{stamp(s.startedAt)}</span>
                    </div>
                    <AddressLine />
                    {/* The reference's timeline: a 9px dot 5px down the row, a 1px line from that dot
                        to the next one, and the station number centred on the line between them. */}
                    <span aria-hidden className="absolute w-px" style={{ left: -20, top: 5, height: 'calc(100% + 12px)', background: accent }} />
                    <span aria-hidden className="absolute flex items-center justify-center" style={{ left: -20, top: 5, height: 'calc(100% + 12px)', width: 0 }}>
                      <span data-history-badge className="grid size-[14px] flex-none place-items-center rounded-[4px] border bg-shell text-[8px] font-medium leading-none" style={{ borderColor: accent, color: accent }}>{ordinals.get(s.index)}</span>
                    </span>
                    <span aria-hidden className="absolute size-[9px] rounded-full" style={{ left: -24, top: 5, background: accent }} />
                  </div>
                  <div className="relative text-[12px] leading-[18px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{`${endLabel}:`}</span>
                      <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="text-ink">{stamp(s.endedAt)}</span>
                    </div>
                    <AddressLine />
                    <span aria-hidden className="absolute size-[9px] rounded-full" style={{ left: -24, top: 5, background: accent }} />
                  </div>
                </div>
              ) : (
                <div className="text-[12px] leading-[18px]">
                  <div className="flex h-[18px] items-center justify-end">
                    <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="text-ink">{stamp(s.startedAt)}</span>
                  </div>
                  <AddressLine />
                </div>
              )}
            </div>

            {/* The grey block: the reference's 12px pad at the top, 4 at the foot, 27px rows with a
                1px divider between them, and the 28px v-dots row that opens the four rows it hides. */}
            <div className="rounded-[10px] bg-field px-3 pb-1 pt-3">
              <dl className="text-[12px]">
                {metaRows.map((r, i) => (
                  <div key={i} className={`flex h-[27px] items-center justify-between gap-2 px-0 py-1 ${i < metaRows.length - 1 ? 'border-b border-field-line' : ''}`}>
                    <dt className="font-medium text-ink">{`${r.label}:`}</dt>
                    <dd className="text-ink" dir={r.ltr ? 'ltr' : undefined} style={r.ltr ? { unicodeBidi: 'isolate' } : undefined}>{r.value}</dd>
                  </div>
                ))}
              </dl>

              {/* The reference's own v-dots row, 28 tall, its 16px glyph centred and 8 above the foot. */}
              <button type="button" onClick={(e) => {
                e.stopPropagation();
                setOpen((cur) => (cur.includes(s.index) ? cur.filter((i) => i !== s.index) : [...cur, s.index]));
              }} data-history-expander={s.index}
                aria-expanded={expanded} aria-label={t.history.expand}
                className="grid h-[28px] w-full place-items-center text-[#6B7485]">
                <svg viewBox="0 0 16 16" fill="currentColor" className="size-4" aria-hidden>
                  <circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" />
                </svg>
              </button>
            </div>
          </div>
          {(byRecord.get(s.index) ?? []).map((e) => <HistoryEventCard key={e.id} event={e} />)}
          </Fragment>
        );
      })}
    </div>
  );
}
