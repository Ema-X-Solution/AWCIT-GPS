'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { HistoryDay, PresetKey } from '@/lib/history';
import { CarIcon, ChevronIcon, ClockIcon, DownloadIcon } from '../ui/icons';
import { HistoryRecords } from './HistoryRecords';

/** The stop thresholds the platform offers, in seconds: 5 seconds to 5 hours, three minutes by default. */
export const STOP_OPTIONS = [5, 10, 15, 30, 60, 120, 180, 240, 300, 600, 900, 1200, 1800, 2700, 3600, 7200, 18000];
export const DEFAULT_STOP_SEC = 180;

const PRESETS: PresetKey[] = ['today', 'yesterday', 'twoDays', 'threeDays', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];

const pad = (n: number) => String(n).padStart(2, '0');
const dateText = (d: Date) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
const timeText = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

interface Props {
  vehicles: Vehicle[];
  vehicleId: string;
  onVehicle: (id: string) => void;
  from: Date;
  to: Date;
  onRange: (from: Date, to: Date) => void;
  stopSec: number;
  onStop: (sec: number) => void;
  includeInvalid: boolean;
  onInvalid: (on: boolean) => void;
  onShow: () => void;
  loading: boolean;
  error: string | null;
  noDevice: boolean;
  data: HistoryDay | null;
  selected: number | null;
  onSelect: (index: number) => void;
  /** The room above the dock, measured by the page: the panel never runs under it. */
  maxHeight: number | null;
}

/**
 * The history panel: the same shape the platform's own history screen has - device, a range with its
 * eight presets and two times, an advanced section with the stop threshold and the invalid-coordinates
 * switch, then the button that loads the day.
 *
 * Every number it shows comes from the api's own answer; the panel formats and never re-derives.
 */
export function HistoryPanel(props: Props) {
  const t = useT();
  const { from, to } = props;
  const [open, setOpen] = useState(true);
  const [dateOpen, setDateOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // A click anywhere outside the date popover puts it away, the way the list's own menus behave.
  useEffect(() => {
    if (!dateOpen) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setDateOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [dateOpen]);

  const stopLabel = (sec: number) =>
    sec < 60 ? t.history.second(sec) : sec < 3600 ? t.history.minute(sec / 60) : t.history.hour(sec / 3600);

  /** A preset moves the dates only; the times in the two fields stay where the operator left them. */
  const applyPreset = (preset: PresetKey) => {
    const range = presetRangeLocal(preset);
    const nextFrom = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate(), from.getHours(), from.getMinutes());
    const nextTo = new Date(range.to.getFullYear(), range.to.getMonth(), range.to.getDate(), to.getHours(), to.getMinutes());
    props.onRange(nextFrom, nextTo);
    setDateOpen(false);
  };

  const setTime = (which: 'from' | 'to', value: string) => {
    const [h, m] = value.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return;
    const base = which === 'from' ? from : to;
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m);
    if (which === 'from') props.onRange(next, to); else props.onRange(from, next);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} title={t.history.open} aria-label={t.history.open}
        className="absolute start-3 top-3 z-[1000] flex h-10 items-center gap-1.5 rounded-xl bg-shell px-2.5 text-brand shadow-xl ring-1 ring-line">
        <ChevronIcon className="size-4 rtl:rotate-180" />
        <ClockIcon className="size-5" />
      </button>
    );
  }

  return (
    <aside data-history-panel="" style={props.maxHeight === null ? undefined : { maxHeight: props.maxHeight }}
      className="absolute start-3 top-3 z-[1000] flex w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-2xl ring-1 ring-line max-md:inset-x-0 max-md:top-0 max-md:w-auto max-md:rounded-b-2xl">
      <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-3">
        <button type="button" onClick={() => setOpen(false)} title={t.history.collapse} aria-label={t.history.collapse}
          className="grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
        </button>
        <h2 className="flex items-center gap-1.5 text-[15px] font-medium text-ink">
          <ClockIcon className="size-4 text-brand" />{t.history.title}
        </h2>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3">
        {/* The form scrolls when the panel is short; the records keep the room they are given. */}
        <div data-history-form className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {/* The device */}
        <label className="text-[12px] font-medium text-ink" htmlFor="history-device">{t.history.device}</label>
        <select id="history-device" value={props.vehicleId} onChange={(e) => props.onVehicle(e.target.value)}
          className={`h-[34px] rounded-[10px] border bg-shell px-2 text-[12px] text-ink outline-none ${props.noDevice ? 'border-red-500' : 'border-line'}`}>
          <option value="">{t.history.devicePlaceholder}</option>
          {props.vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        {props.noDevice && <p data-history-no-device className="text-[12px] text-red-500">{t.history.noDevice}</p>}

        {/* The range: a field that opens the presets and the two times */}
        <label className="mt-1 text-[12px] font-medium text-ink">{t.history.date}</label>
        <div ref={box}>
          <button type="button" onClick={() => setDateOpen((o) => !o)} data-history-range
            className="flex h-[34px] w-full items-center justify-between rounded-[10px] border border-line bg-shell px-2 text-[12px] text-ink-dim">
            <span dir="ltr" className="truncate">{`${timeText(from)} ${dateText(from)} – ${timeText(to)} ${dateText(to)}`}</span>
            <span aria-hidden className="text-[14px] leading-none">×</span>
          </button>

          {dateOpen && (
            <div data-history-datepicker className="mt-1 w-full rounded-[10px] border border-line bg-shell p-2">
              <div className="grid grid-cols-2 gap-1">
                {PRESETS.map((p) => (
                  <button key={p} type="button" onClick={() => applyPreset(p)}
                    className="h-[30px] rounded-lg px-2 text-start text-[12px] text-ink hover:bg-shell-2">{t.history.presets[p]}</button>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
                <label className="text-[11px] text-ink-dim">{t.history.from}
                  <input type="time" value={timeText(from)} onChange={(e) => setTime('from', e.target.value)}
                    className="ms-1 h-[28px] rounded-lg border border-line bg-shell px-1 text-[12px] text-ink" />
                </label>
                <label className="text-[11px] text-ink-dim">{t.history.to}
                  <input type="time" value={timeText(to)} onChange={(e) => setTime('to', e.target.value)}
                    className="ms-1 h-[28px] rounded-lg border border-line bg-shell px-1 text-[12px] text-ink" />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Advanced: the stop threshold and the invalid-coordinate switch */}
        <button type="button" onClick={() => setAdvanced((a) => !a)} data-history-advanced
          className="mt-1 flex h-[30px] items-center justify-between rounded-lg text-[12px] font-medium text-ink hover:bg-shell-2">
          {t.history.advanced}
          <ChevronIcon className={`size-3.5 text-ink-dim ${advanced ? 'rotate-180' : ''}`} />
        </button>
        {advanced && (
          <div data-history-advanced-body className="flex flex-col gap-2">
            <select value={props.stopSec} onChange={(e) => props.onStop(Number(e.target.value))}
              aria-label={t.history.stop}
              className="h-[34px] rounded-[10px] border border-line bg-shell px-2 text-[12px] text-ink outline-none">
              {STOP_OPTIONS.map((sec) => <option key={sec} value={sec}>{`> ${stopLabel(sec)}`}</option>)}
            </select>
            <label className="flex items-center gap-2 text-[12px] text-ink">
              <input type="checkbox" checked={props.includeInvalid} onChange={(e) => props.onInvalid(e.target.checked)}
                className="size-4 rounded accent-[#0AA5CA]" />
              {t.history.showInvalid}
            </label>
          </div>
        )}

        {props.error && <p data-history-error className="text-[12px] text-red-500">{props.error}</p>}


        </div>
        {/* The summary and the records sit at the foot of the panel, so the dock's top edge is the
            floor for both. The summary is one row: on a 720-high window a two-column card left no room
            for a whole record card above the dock. */}
        <div data-history-records-block className="flex shrink-0 flex-col">
          {/* The buttons are pinned with the records: the main action must never be the thing a short
              panel scrolls out of sight. */}
          <div className="mb-1 flex items-center gap-2">
            <button type="button" disabled title={t.history.export} aria-label={t.history.export}
              className="grid h-[34px] w-[52px] cursor-not-allowed place-items-center rounded-lg border border-line text-ink-dim opacity-60">
              <DownloadIcon className="size-4" />
            </button>
            <button type="button" onClick={props.onShow} data-history-show
              className="h-[34px] flex-1 rounded-lg bg-[#0AA5CA] text-[14px] font-medium text-white disabled:opacity-60"
              disabled={props.loading}>
              {props.loading ? t.history.loading : t.history.show}
            </button>
          </div>
          {props.data && props.data.segments.length > 0 && (
            <div data-history-summary className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[10px] border border-line px-2 py-1 text-[11.5px] text-ink-dim">
              <span className="font-medium text-ink">{t.history.records(props.data.segments.length)}</span>
              <span>{t.history.distance} <span className="text-ink">{`${(props.data.totals.distanceM / 1000).toFixed(2)} ${t.trips.km}`}</span></span>
              <span>{t.history.maxSpeed} <span className="text-ink">{`${Math.round(props.data.totals.maxSpeedKmh)} ${t.vehicle.kmh}`}</span></span>
              <span>{t.history.moving} <span className="text-ink">{t.widgets.duration(Math.floor(props.data.totals.movingSec / 3600), Math.floor((props.data.totals.movingSec % 3600) / 60), props.data.totals.movingSec % 60)}</span></span>
              <span>{t.history.stopped} <span className="text-ink">{t.widgets.duration(Math.floor(props.data.totals.stoppedSec / 3600), Math.floor((props.data.totals.stoppedSec % 3600) / 60), props.data.totals.stoppedSec % 60)}</span></span>
            </div>
          )}
          {props.data && props.data.segments.length > 0 && (
            <HistoryRecords segments={props.data.segments} selected={props.selected} onSelect={props.onSelect} />
          )}
          {props.data && props.data.segments.length === 0 && (
            <p data-history-empty className="mt-1 text-[12px] text-ink-dim">{t.history.empty}</p>
          )}
        </div>
        {/* The instruction is for an empty panel only: the moment a device is picked it goes. */}
        {!props.vehicleId && !props.loading && !props.error && (
          <p data-history-hint className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-dim"><CarIcon className="size-3.5" />{t.history.notYet}</p>
        )}
      </div>
    </aside>
  );
}

/** The presets, in the browser's own timezone; the api takes the two instants it is given. */
function presetRangeLocal(preset: PresetKey): { from: Date; to: Date } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59);
  const days = (n: number) => new Date(start.getTime() - n * 86_400_000);
  const sunday = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
  switch (preset) {
    case 'yesterday': return { from: days(1), to: endOf(days(1)) };
    case 'twoDays': return { from: days(2), to: endOf(days(2)) };
    case 'threeDays': return { from: days(3), to: endOf(days(3)) };
    case 'thisWeek': return { from: sunday(start), to: endOf(start) };
    case 'lastWeek': {
      const lastSunday = new Date(sunday(start).getTime() - 7 * 86_400_000);
      return { from: lastSunday, to: endOf(new Date(lastSunday.getTime() + 6 * 86_400_000)) };
    }
    case 'thisMonth': return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOf(start) };
    case 'lastMonth': return {
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      to: endOf(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
    default: return { from: start, to: endOf(start) };
  }
}
