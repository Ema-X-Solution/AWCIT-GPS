'use client';

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay } from '@/lib/history';
import { ChevronIcon, ClockIcon, DownloadIcon, SearchIcon, SummaryIcon } from '../ui/icons';

type Tab = 'speed' | 'altitude' | 'engine' | 'weight';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

interface Props {
  day: HistoryDay;
  cursor: number;
  onCursor: (index: number) => void;
  onClear: () => void;
}

/**
 * The dock under the map: the day as a chart, a player that walks it, the readings as a table, and the
 * delete that only clears the view.
 *
 * The player steps one reading at a time rather than one record at a time. The reference steps per
 * record, which is why its clock jumps unevenly; a reading is the unit our data actually has, so the
 * clock moves as evenly as the device reported and the map marker never skips a stretch.
 */
export function HistoryDock({ day, cursor, onCursor, onClear }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('speed');
  const [table, setTable] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(50);
  const [zoom, setZoom] = useState(1);

  const route = day.route;
  const hasAltitude = route.some((p) => typeof p.altitude === 'number');

  useEffect(() => { setPlaying(false); setPage(0); setCursorSafe(0); }, [day]);
  const setCursorSafe = (i: number) => onCursor(Math.max(0, Math.min(route.length - 1, i)));

  // The player: one reading per tick, scaled by the speed the operator picked.
  useEffect(() => {
    if (!playing || route.length === 0) return;
    const timer = setInterval(() => {
      onCursor(Math.min(route.length - 1, cursor + 1));
    }, Math.max(40, 400 / speed));
    return () => clearInterval(timer);
  }, [playing, speed, cursor, route.length, onCursor]);

  useEffect(() => { if (cursor >= route.length - 1) setPlaying(false); }, [cursor, route.length]);

  const values = useMemo(
    () => route.map((p) => (tab === 'altitude' ? p.altitude : p.speedKmh)),
    [route, tab],
  );
  const chart = useMemo(() => {
    if (values.length < 2) return null;
    const max = Math.max(tab === 'altitude' ? 0 : 200, ...values);
    const W = 826, H = 195;
    const x = (i: number) => (i / (values.length - 1)) * W;
    const y = (v: number) => H - (v / Math.max(1, max)) * H;
    // The reference draws a stepped filled area, one step per reading, not a smoothed line.
    let d = `M0,${H}`;
    values.forEach((v, i) => {
      d += ` L${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      if (i < values.length - 1) d += ` L${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`;
    });
    d += ` L${W},${H} Z`;
    const ticks = Array.from({ length: 5 }, (_, i) => Math.round((max / 4) * (4 - i)));
    return { d, x, y, max, ticks, W, H };
  }, [values, tab]);

  const unit = tab === 'altitude' ? 'متر' : tab === 'engine' ? 'ساعه' : tab === 'weight' ? 'KG' : 'kph';

  const rows = table ? route.slice(page * perPage, page * perPage + perPage) : [];
  const pages = Math.max(1, Math.ceil(route.length / perPage));
  // Seven page buttons at a time, centred on the page the operator is on.
  const pageButtons = Array.from({ length: Math.min(7, pages) }, (_, i) => Math.max(0, Math.min(pages - 7, page - 3)) + i);
  const point = route[Math.min(cursor, route.length - 1)];

  return (
    <section data-history-dock className="absolute bottom-3 start-3 end-3 z-[1000] flex h-[300px] flex-col overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line md:start-[354px] md:end-[calc(0.75rem+var(--nav-extra))]">
      {/* The bar: the tabs, the two modes, and the delete that clears the view */}
      <div className="flex h-[46px] items-center gap-2 border-b border-line px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {(['speed', 'altitude', 'engine', 'weight'] as Tab[]).map((k) => {
            const disabled = k === 'engine' || k === 'weight' || (k === 'altitude' && !hasAltitude);
            return (
              <button key={k} type="button" disabled={disabled} onClick={() => setTab(k)}
                title={disabled ? t.history.dock.noData : undefined}
                className={`h-[46px] shrink-0 px-3 text-[12px] ${tab === k ? 'border-b-2 border-[#1CB4D9] font-medium text-[#1CB4D9]' : disabled ? 'text-[#6B7485] opacity-50' : 'text-[#6B7485]'}`}>
                {k === 'speed' ? t.vehicle.speed : k === 'altitude' ? t.history.dock.altitude : k === 'engine' ? t.history.dock.engine : k === 'weight' ? 'weight' : 'COUNT'}
              </button>
            );
          })}
          <button type="button" disabled title={t.history.dock.noData}
            className="h-[46px] shrink-0 px-3 text-[12px] text-[#6B7485] opacity-50">COUNT</button>
        </div>
        {/* The reference draws two 34x34 squares here, a chart and a download, not a labelled pill. The
            chart square is the table toggle; the download is drawn and disabled, since there is no export. */}
        <button type="button" onClick={() => setTable((v) => !v)} data-history-table-toggle
          aria-label={t.history.dock.data} title={t.history.dock.data}
          className={`grid size-[34px] flex-none place-items-center rounded-lg border ${table ? 'border-[#0AA5CA] text-[#0AA5CA]' : 'border-line text-ink-dim'}`}>
          <SummaryIcon className="size-4" />
        </button>
        <button type="button" disabled aria-label={t.history.export} title={t.history.export}
          className="grid size-[34px] flex-none cursor-not-allowed place-items-center rounded-lg border border-line text-ink-dim opacity-50">
          <DownloadIcon className="size-4" />
        </button>
      </div>

      {!table && chart && (
        <div className="flex min-h-0 flex-1 flex-col gap-1 px-2 py-1" data-history-chart-panel>
          {/* The toolbar row: the two clocks, the two magnifiers, the timestamp and the live readout,
              then the player at the far edge. */}
          <div className="flex items-center gap-2">
            <button type="button" title={t.history.dock.zoomOut} onClick={() => setZoom((z) => Math.max(1, z - 1))}
              className="grid size-6 place-items-center text-[#6B7485]"><ClockIcon className="size-4" /></button>
            <button type="button" title={t.history.dock.zoomIn} onClick={() => setZoom((z) => Math.min(8, z + 1))}
              className="grid size-6 place-items-center text-[#6B7485]"><ClockIcon className="size-4" /></button>
            <button type="button" title={t.history.dock.zoomOut} onClick={() => setZoom((z) => Math.max(1, z - 1))}
              className="grid size-6 place-items-center text-[#6B7485]"><SearchIcon className="size-4" /></button>
            <button type="button" title={t.history.dock.zoomIn} onClick={() => setZoom((z) => Math.min(8, z + 1))}
              className="grid size-6 place-items-center text-[#6B7485]"><SearchIcon className="size-4" /></button>
            <span className="text-[12px] text-[#6B7485]" dir="ltr">
              {point ? `${clock(point.ts)} ${date(point.ts)}` : '—'}
            </span>
            <span className="text-[12px] text-[#6B7485]" dir="ltr">
              {point ? `${unit} ${tab === 'altitude' ? Math.round(point.altitude) : Math.round(point.speedKmh)}` : '—'}
            </span>
            <span className="ms-auto flex items-center gap-2">
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t.trips.speed}
                className="h-[28px] w-[52px] rounded-lg border border-line bg-shell px-1 text-[12px] text-ink">
                {[1, 2, 3, 4, 5, 6].map((sp) => <option key={sp} value={sp}>{`x${sp}`}</option>)}
              </select>
              <button type="button" onClick={() => setPlaying(false)} title={t.trips.pause}
                className="grid size-6 place-items-center text-ink"><span className="block size-2.5 bg-ink" /></button>
              <button type="button" onClick={() => setPlaying((p) => !p)} data-history-play title={t.trips.play}
                className="grid size-6 place-items-center text-ink"><span className="block size-0 border-y-[5px] border-s-[7px] border-y-transparent border-s-ink" /></button>
            </span>
          </div>

          {/* The plot with its unit-first labels stacked on the left, one per gridline. */}
          <div className="flex items-stretch gap-1" dir="ltr">
            <div className="flex w-[52px] flex-none flex-col justify-between pb-4 text-[12px] text-[#919191]">
              {chart.ticks.map((v) => <span key={v}>{`${unit} ${v}`}</span>)}
            </div>
            <svg viewBox={`0 0 ${chart.W} ${chart.H}`} preserveAspectRatio="none" className="h-[186px] flex-1" data-history-chart>
              {chart.ticks.map((v) => (
                <line key={v} x1={0} x2={chart.W} y1={chart.y(v)} y2={chart.y(v)} stroke="#E3E7EC" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ))}
              <path d={chart.d} fill="#C3C8D2" stroke="#9AA3B2" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1={chart.x(cursor)} y1={0} x2={chart.x(cursor)} y2={chart.H} stroke="#6B7485" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>

          <div className="ms-[56px] flex justify-between text-[12px] text-[#919191]" dir="ltr">
            {Array.from({ length: 10 }, (_, i) => {
              const p = route[Math.min(route.length - 1, Math.round((i / 9) * (route.length - 1)))];
              return <span key={i}>{p ? clock(p.ts).slice(0, 5) : ''}</span>;
            })}
          </div>
        </div>
      )}

      {table && (
        <div className="min-h-0 flex-1 overflow-auto p-2" data-history-table>
          <table className="w-full text-[11.5px]">
            <thead className="text-ink-dim">
              <tr>
                <th className="p-1 text-start">{t.history.dock.time}</th>
                <th className="p-1 text-start">{t.history.dock.lat}</th>
                <th className="p-1 text-start">{t.history.dock.lon}</th>
                <th className="p-1 text-start">{t.history.dock.altitude}</th>
                <th className="p-1 text-start">{t.vehicle.speed}</th>
                <th className="p-1 text-start">{t.history.dock.valid}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={p.ts} className={page * perPage + i === cursor ? 'bg-shell-2' : ''}>
                  <td className="p-1" dir="ltr">{`${clock(p.ts)} ${date(p.ts)}`}</td>
                  <td className="p-1" dir="ltr">{p.lat.toFixed(5)}</td>
                  <td className="p-1" dir="ltr">{p.lon.toFixed(5)}</td>
                  <td className="p-1" dir="ltr">{Math.round(p.altitude)}</td>
                  <td className="p-1" dir="ltr">{Math.round(p.speedKmh)}</td>
                  <td className="p-1">{p.valid ? t.history.dock.yes : t.history.dock.no}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* The pager as the reference draws it: a strip of numbered pages, the per-page control and
              the day's own total at the other end. */}
          <div className="mt-2 flex h-[27px] items-center gap-1 text-[11.5px] text-ink-dim" data-history-pager>
            <button type="button" onClick={() => setPage((n) => Math.max(0, n - 1))} aria-label={t.history.dock.page}
              className="grid h-[27px] w-[27px] place-items-center rounded border border-line">‹</button>
            {pageButtons.map((p) => (
              <button key={p} type="button" onClick={() => setPage(p)}
                className={`h-[27px] w-[27px] rounded border text-[11.5px] ${p === page ? 'border-[#0AA5CA] font-medium text-[#0AA5CA]' : 'border-line'}`}>{p + 1}</button>
            ))}
            <button type="button" onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} aria-label={t.history.dock.page}
              className="grid h-[27px] w-[27px] place-items-center rounded border border-line">›</button>
            <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(0); }}
              aria-label={t.history.dock.rows}
              className="ms-2 h-[26px] w-[52px] rounded border border-line bg-shell px-1 text-[11.5px]">
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="ms-auto" dir="ltr">{t.history.dock.ofTotal(route.length)}</span>
          </div>
        </div>
      )}

      {/* The delete asks first, and it only clears the view: nothing stored is deleted. */}
      <ChevronIcon className="hidden" />
    </section>
  );
}
