'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LinesSkeleton, SkeletonBar } from '@/components/ui/Skeleton';
import type { Vehicle } from '@/lib/types';
import type { HistoryDay, HistoryEvent, PresetKey } from '@/lib/history';
import { BellIcon, CarIcon, ChevronIcon, ClockIcon, DownloadIcon, SearchIcon, TrashIcon } from '../ui/icons';
import { HistoryRecords } from './HistoryRecords';
import { HistoryDatePicker } from './HistoryDatePicker';
import { downloadText, historyCsv, historyGpx, historyKml } from '@/lib/history-export';

/** One list, reused: a fresh [] on every render would re-run the list's grouping for nothing. */
const NO_EVENTS: HistoryEvent[] = [];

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
  onClear: () => void;
  loading: boolean;
  error: string | null;
  noDevice: boolean;
  data: HistoryDay | null;
  selected: number | null;
  onSelect: (index: number) => void;
  /** The room above the dock, measured by the page: the panel never runs under it. */
  maxHeight: number | null;
  /** Folded to the reference's own 35x35 square, so the map and the dock take the width. */
  collapsed: boolean;
  onCollapsed: (collapsed: boolean) => void;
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
  const [dateOpen, setDateOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [confirm, setConfirm] = useState(false);
  /** The export menu beside the download button, as the reference opens it. */
  const [exportOpen, setExportOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const rangeBtn = useRef<HTMLButtonElement>(null);
  /** The device picker: a list you can search, because an account can hold many vehicles. */
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [deviceQuery, setDeviceQuery] = useState('');
  const deviceBox = useRef<HTMLDivElement>(null);
  const deviceSearch = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!props.data) setExportOpen(false);
  }, [props.data]);

  useEffect(() => {
    if (!deviceOpen) return;
    const away = (e: MouseEvent) => { if (deviceBox.current && !deviceBox.current.contains(e.target as Node)) setDeviceOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [deviceOpen]);

  useEffect(() => {
    if (deviceOpen) deviceSearch.current?.focus();
  }, [deviceOpen]);

  // A click anywhere outside the date popover puts it away, the way the list's own menus behave.
  // The datepicker is a portal outside this panel now: it closes itself on an outside click.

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

  if (props.collapsed) {
    // The reference folds the panel to a 35x35 square holding the screen's own icon: the map keeps the
    // room, and the dock underneath runs the full width of the page.
    return (
      <button type="button" onClick={() => props.onCollapsed(false)} title={t.history.open} aria-label={t.history.open}
        data-history-panel-collapsed
        className="absolute start-3 top-3 z-[1000] grid size-[35px] place-items-center rounded-[10px] bg-shell text-[#0AA5CA] shadow-[0_5px_15px_rgba(0,0,0,.08),0_15px_35px_rgba(60,66,87,.2)] ring-1 ring-field-line">
        <ClockIcon className="size-5" />
      </button>
    );
  }

  const current = props.vehicles.find((v) => v.id === props.vehicleId);
  const needle = deviceQuery.trim().toLowerCase();
  const filtered = needle ? props.vehicles.filter((v) => v.name.toLowerCase().includes(needle)) : props.vehicles;

  return (
    <aside data-history-panel="" style={props.maxHeight === null ? undefined : { maxHeight: props.maxHeight }}
      className="absolute start-3 top-3 z-[1000] flex w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-[0_15px_15px_rgba(0,0,0,.08),0_15px_35px_rgba(60,66,87,.12),0_2px_9px_rgba(0,0,0,.15)] ring-1 ring-field-line max-md:inset-x-0 max-md:top-0 max-md:w-auto max-md:rounded-b-2xl">
      <div className="flex h-[57px] shrink-0 items-center gap-1.5 border-b border-field-line px-3">
        <button type="button" onClick={() => props.onCollapsed(true)} title={t.history.collapse} aria-label={t.history.collapse}
          className="grid size-7 place-items-center rounded-[8px] border border-field-line bg-shell text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
        </button>
        <h2 className="flex items-center gap-1.5 text-[16px] font-medium text-ink">
          <ClockIcon className="size-4 text-brand" />{t.history.title}
        </h2>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {/* The form keeps its own height and the records take every pixel that is left: opening the
            advanced block takes 108 off the window, exactly as it does in the reference. */}
        <div data-history-form className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-2 [&>*]:shrink-0">
        {/* The device */}
        <label className="text-[12px] font-medium text-ink" htmlFor="history-device">{t.history.device}</label>
        <div ref={deviceBox} className="relative">
          <button id="history-device" type="button" data-history-device aria-expanded={deviceOpen}
            onClick={() => { setDeviceOpen((o) => !o); setDeviceQuery(''); }}
            style={{ height: 32 }}
            className={`flex w-full items-center justify-between rounded-[10px] border bg-shell px-2 text-[12px] outline-none ${props.noDevice ? 'border-red-500' : 'border-field-line'}`}>
            <span className={`truncate ${current ? 'text-ink' : 'text-ink-dim'}`}>{current ? current.name : t.history.devicePlaceholder}</span>
            <ChevronIcon className="size-3 rotate-90 text-ink-dim" />
          </button>
          {deviceOpen && (
            <div data-history-device-menu className="absolute inset-x-0 top-[36px] z-[1200] rounded-[10px] border border-field-line bg-shell p-1 shadow-[0_15px_35px_rgba(60,66,87,.2)]">
              <div className="flex items-center gap-1 rounded-[8px] border border-field-line px-2">
                <SearchIcon className="size-3.5 flex-none text-ink-dim" />
                <input ref={deviceSearch} value={deviceQuery} onChange={(e) => setDeviceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setDeviceOpen(false);
                    if (e.key === 'Enter') { const first = filtered[0]; if (first) { props.onVehicle(first.id); setDeviceOpen(false); setDeviceQuery(''); } }
                  }}
                  placeholder={t.history.searchDevice} data-history-device-search
                  className="h-[28px] w-full bg-transparent text-[12px] text-ink outline-none" />
              </div>
              <ul className="mt-1 max-h-[200px] overflow-y-auto">
                {filtered.map((v) => (
                  <li key={v.id}>
                    <button type="button" onClick={() => { props.onVehicle(v.id); setDeviceOpen(false); setDeviceQuery(''); }}
                      className={`w-full truncate rounded-[8px] px-2 py-1.5 text-start text-[12px] ${v.id === props.vehicleId ? 'bg-brand-soft text-brand-ink' : 'text-ink hover:bg-shell-2'}`}>{v.name}</button>
                  </li>
                ))}
                {filtered.length === 0 && <li className="px-2 py-1.5 text-[12px] text-ink-dim">{t.history.noDeviceMatch}</li>}
              </ul>
            </div>
          )}
        </div>
        {props.noDevice && <p data-history-no-device className="text-[12px] text-red-500">{t.history.noDevice}</p>}

        {/* The range: a field that opens the presets and the two times */}
        <label className="mt-1 text-[12px] font-medium text-ink">{t.history.date}</label>
        <div ref={box}>
          <button ref={rangeBtn} type="button" onClick={() => setDateOpen((o) => !o)} data-history-range
            className="flex h-[30px] w-full items-center justify-between rounded-[10px] border border-field-line bg-shell px-2 text-[12px] font-medium text-ink-dim outline-none focus:outline-none focus-visible:outline-none">
            {/*
              The platform's own field: the start on the right, a dash, the end on the left, each side written
              date-then-time in the markup, which the right-to-left flow draws time-first.
            */}
            <span className="flex items-center gap-1 truncate">
              <span>{`${dateText(from)} ${timeText(from)}`}</span>
              <span>–</span>
              <span>{`${dateText(to)} ${timeText(to)}`}</span>
            </span>
            <span aria-hidden className="text-[12px] leading-none">×</span>
          </button>

          {dateOpen && (
            <HistoryDatePicker from={from} to={to} anchor={rangeBtn.current}
              onRange={props.onRange} onPreset={applyPreset} onClose={() => setDateOpen(false)} />
          )}
        </div>

        {/* Advanced: the stop threshold and the invalid-coordinate switch */}
        <button type="button" onClick={() => setAdvanced((a) => !a)} data-history-advanced
          className="mt-1 flex h-[37px] items-center justify-between rounded-lg text-[14px] font-medium text-[#0AA5CA]">
          {t.history.advanced}
          <ChevronIcon className={`size-3.5 text-[#0AA5CA] ${advanced ? 'rotate-180' : ''}`} />
        </button>
        {advanced && (
          <div data-history-advanced-body className="flex flex-col gap-[15px] pt-[17px]">
            <select value={props.stopSec} onChange={(e) => props.onStop(Number(e.target.value))}
              aria-label={t.history.stop}
              className="h-[34px] rounded-[10px] border border-field-line bg-shell px-2 text-[12px] text-ink outline-none">
              {STOP_OPTIONS.map((sec) => <option key={sec} value={sec}>{`> ${stopLabel(sec)}`}</option>)}
            </select>
            <label className="flex items-center gap-2 text-[14px] text-ink">
              <input type="checkbox" checked={props.includeInvalid} onChange={(e) => props.onInvalid(e.target.checked)}
                className="size-4 rounded accent-[#0AA5CA]" />
              {t.history.showInvalid}
            </label>
          </div>
        )}

        {props.error && <p data-history-error className="text-[12px] text-red-500">{props.error}</p>}


        {/* The buttons are pinned at the foot: the main action never scrolls away. */}
        {/* The buttons are pinned with the records: the main action must never be the thing a short
            panel scrolls out of sight. */}
        <div className="mb-1 flex items-center gap-2">
          <button type="button" onClick={props.onShow} data-history-show
            className="h-[34px] w-[186px] rounded-lg bg-[#0AA5CA] text-[14px] font-medium text-white disabled:opacity-60"
            disabled={props.loading}>
            {/* The label stays where it is; the bar says the work is running without renaming the button. */}
            {props.loading ? <SkeletonBar className="mx-auto w-16 bg-white/60" /> : t.history.show}
          </button>
          {/* The reference's download button opens its own menu of file formats beside the panel. */}
          <div className="relative">
            <button type="button" onClick={() => setExportOpen((o) => !o)} disabled={!props.vehicleId || !props.data} data-history-export
              title={t.history.export} aria-label={t.history.export}
              className={`grid h-[34px] w-[52px] place-items-center rounded-lg border border-field-line text-[#6B7485] ${props.vehicleId && props.data ? 'hover:bg-shell-2' : 'cursor-not-allowed opacity-60'}`}>
              <DownloadIcon className="size-3.5" />
            </button>
            {exportOpen && props.data && (
              <div data-history-export-menu
                className="absolute bottom-10 start-0 z-[1200] w-[136px] overflow-hidden rounded-lg border border-field-line bg-shell py-1 shadow-lg">
                {([['csv', 'CSV'], ['kml', 'KML'], ['gpx', 'GPX']] as const).map(([kind, label]) => (
                  <button key={kind} type="button" data-history-export-kind={kind}
                    onClick={() => {
                      const day = props.data!;
                      const name = `${day.vehicleName}-${dateText(new Date(day.route[0]?.ts ?? Date.now()))}`;
                      if (kind === 'csv') downloadText(`${name}.csv`, 'text/csv;charset=utf-8', historyCsv(day, ['وقت', 'خط العرض', 'خط الطول', 'الارتفاع', 'السرعة', 'إحداثيات صالحة']));
                      else if (kind === 'kml') downloadText(`${name}.kml`, 'application/vnd.google-earth.kml+xml', historyKml(day, day.vehicleName));
                      else downloadText(`${name}.gpx`, 'application/gpx+xml', historyGpx(day, day.vehicleName));
                      setExportOpen(false);
                    }}
                    className="block w-full px-3 py-1.5 text-start text-[12px] text-ink hover:bg-shell-2">{label}</button>
                ))}
              </div>
            )}
          </div>
          {props.data && props.data.segments.length > 0 && (
            <button type="button" onClick={() => setConfirm(true)} data-history-delete title={t.history.dock.delete}
              aria-label={t.history.dock.delete}
              className="grid h-[34px] w-[52px] place-items-center rounded-lg border border-field-line text-[#6B7485] hover:bg-shell-2">
              <TrashIcon className="size-3.5" />
            </button>
          )}
        </div>

        {/* The instruction is for an empty panel only: the moment a device is picked it goes. */}
        {!props.vehicleId && !props.loading && !props.error && (
          <p data-history-hint className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-dim"><CarIcon className="size-3.5" />{t.history.notYet}</p>
        )}
        </div>

        {/* The records are on their way: the panel keeps its height with the bars of a list. */}
        {props.loading && !props.data && <LinesSkeleton lines={6} className="px-1 py-2" />}

        {props.data && (props.data.segments.length > 0 || (props.data.events ?? []).length > 0) && (
          <HistoryRecords segments={props.data.segments} events={props.data.events ?? NO_EVENTS} selected={props.selected} onSelect={props.onSelect} />
        )}
        {props.data && props.data.segments.length === 0 && (props.data.events ?? []).length === 0 && (
          <p data-history-empty className="mt-1 flex items-center gap-1.5 text-[14px] text-ink-dim"><SearchIcon className="size-4" />{t.history.empty}</p>
        )}
        {/* A day with records but no alerts says so as a status line, not as a switch that does nothing. */}
        {props.data && props.data.segments.length > 0 && (props.data.events ?? []).length === 0 && (
          <p data-history-events-status role="status" className="flex items-center gap-1.5 px-1 pb-1 pt-0.5 text-[12px] text-ink-dim">
            <BellIcon className="size-3.5" />{t.history.map.noEvents}
          </p>
        )}
      </div>

      {/* The delete asks first, and it only clears the view: nothing stored is deleted. */}
      {confirm && (
        <div className="absolute inset-0 z-[1200] grid place-items-center bg-black/30 p-4" data-history-confirm>
          <div className="w-[320px] rounded-xl bg-shell p-3 shadow-2xl ring-1 ring-line">
            <h3 className="text-[13px] font-semibold text-ink">{t.history.dock.deleteTitle}</h3>
            <p className="mt-1 text-[12px] text-ink-dim">{t.history.dock.deleteBody}</p>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConfirm(false)} data-history-confirm-cancel
                className="h-[30px] rounded-lg px-3 text-[12px] text-ink-dim ring-1 ring-line">{t.history.dock.deleteCancel}</button>
              <button type="button" onClick={() => { setConfirm(false); props.onClear(); }} data-history-confirm-ok
                className="h-[30px] rounded-lg bg-red-500 px-3 text-[12px] font-medium text-white">{t.history.dock.deleteOk}</button>
            </div>
          </div>
        </div>
      )}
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
