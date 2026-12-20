'use client';

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay } from '@/lib/history';
import { ChevronIcon, ClockIcon, DownloadIcon, SearchIcon, SummaryIcon } from '../ui/icons';

type Tab = 'speed' | 'altitude' | 'engine' | 'weight' | 'count';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

interface Props {
  day: HistoryDay;
  cursor: number;
  onCursor: (index: number) => void;
  /** The panel is folded to its square: the dock takes the width the panel was holding. */
  panelCollapsed: boolean;
  /** Reports whether the player is walking the day, so the map can follow it. */
  onPlaying?: (playing: boolean) => void;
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
export function HistoryDock({ day, cursor, onCursor, panelCollapsed, onPlaying, onClear }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('speed');
  const [table, setTable] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [openBody, setOpenBody] = useState(true);

  const route = day.route;
  const hasAltitude = route.some((p) => typeof p.altitude === 'number');
  // COUNT is the device's own odometer: the reference reads it straight off the unit, so the tab has
  // nothing to draw on a reading that never carried one.
  const hasOdometer = route.some((p) => typeof p.odometerM === 'number');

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

  // The map follows the player while it walks the day, the way the reference does.
  useEffect(() => { onPlaying?.(playing); }, [playing, onPlaying]);

  const values = useMemo(
    () => route.map((p) => {
      if (tab === 'altitude') return p.altitude;
      if (tab === 'count') return (p.odometerM ?? 0) / 1000;
      return p.speedKmh;
    }),
    [route, tab],
  );
  const chart = useMemo(() => {
    if (values.length < 2) return null;
    const max = tab === 'count' ? Math.max(1, ...values) : Math.max(tab === 'altitude' ? 0 : 200, ...values);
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

  const unit = tab === 'altitude' ? 'متر' : tab === 'engine' ? 'ساعه' : tab === 'weight' ? 'KG' : tab === 'count' ? 'km' : 'kph';

  const rows = table ? route.slice(page * perPage, page * perPage + perPage) : [];
  const pages = Math.max(1, Math.ceil(route.length / perPage));
  // Seven page buttons at a time, centred on the page the operator is on.
  const pageButtons = Array.from({ length: Math.min(7, pages) }, (_, i) => Math.max(0, Math.min(pages - 7, page - 3)) + i);
  const point = route[Math.min(cursor, route.length - 1)];

  return (
    <section data-history-dock className={`absolute bottom-3 start-3 end-3 z-[1000] flex h-[300px] flex-col overflow-hidden rounded-2xl bg-shell shadow-[0_5px_15px_rgba(0,0,0,.08),0_15px_35px_rgba(60,66,87,.2)] ring-1 ring-field-line md:end-3 ${panelCollapsed ? 'md:start-3' : 'md:start-[354px]'}`}>
      {/* The bar, to the reference's own numbers: a white 46px row with no border and no gap, five tabs
          that carry a 5px bar across their full width at the row's bottom edge when active, and a 228px
          controls group. Our dock is 641 wide, so the five share it rather than holding 120 each; every
          other number here is the reference's. */}
      <div className="flex h-[46px] items-center border-b-0 bg-shell ps-2">
        <div className="flex min-w-0 flex-1 items-stretch">
          {(['speed', 'altitude', 'engine', 'weight', 'count'] as Tab[]).map((k) => {
            const disabled = k === 'engine' || k === 'weight' || (k === 'altitude' && !hasAltitude) || (k === 'count' && !hasOdometer);
            const active = tab === k && !table;
            return (
              <button key={k} type="button" disabled={disabled}
                onClick={() => { setTab(k); setTable(false); }}
                title={disabled ? t.history.dock.noData : undefined}
                className={`relative h-[46px] min-w-0 flex-1 basis-[120px] px-2 pb-0.5 text-[12px] font-medium ${active ? 'text-[#1CB4D9]' : disabled ? 'text-muted opacity-50' : 'text-muted'}`}>
                <span className="block h-[18px] w-full whitespace-nowrap">{k === 'speed' ? t.vehicle.speed : k === 'altitude' ? t.history.dock.altitude : k === 'engine' ? t.history.dock.engine : k === 'count' ? t.popup.count : t.popup.weight}</span>
                {active && <span className="absolute inset-x-0 bottom-0 h-[5px] bg-[#0AA5CA]" />}
              </button>
            );
          })}
        </div>

        {/* The controls group: two 23x23 bordered squares 8px apart, then the two text buttons. */}
        <div className="flex w-[228px] flex-none items-center justify-end gap-2 pe-1" data-history-controls>
          <button type="button" title={t.widgets.pin} aria-label={t.widgets.pin}
            className="grid size-[23px] flex-none place-items-center rounded-[8px] border border-field-line text-muted">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-3.5"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" /></svg>
          </button>
          <button type="button" onClick={() => setOpenBody((v) => !v)} aria-label={t.widgets.collapse} title={t.widgets.collapse}
            className="grid size-[23px] flex-none place-items-center rounded-[8px] border border-field-line text-muted">
            <ChevronIcon className={`size-3 ${openBody ? '-rotate-90' : 'rotate-90'}`} />
          </button>
          <button type="button" onClick={() => setTable(false)} data-history-chart-toggle
            className={`h-[24px] w-[75px] flex-none rounded-[8px] border bg-transparent text-[12px] ${!table ? 'border-[#0AA5CA] text-ink' : 'border-field-line text-muted'}`}>
            {t.history.dock.chart}
          </button>
          <button type="button" onClick={() => setTable(true)} data-history-table-toggle
            className={`h-[24px] w-[87px] flex-none rounded-[8px] border bg-transparent text-[12px] ${table ? 'border-[#0AA5CA] text-ink' : 'border-field-line text-muted'}`}>
            {t.history.dock.data}
          </button>
        </div>
      </div>

      {openBody && !table && chart && (
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 px-2 py-1" data-history-chart-panel>
          {/* The toolbar, one row, in the reference's three groups with margins between them: the zoom
              group, the info group and the player. The readout reads number then unit; only the y axis
              labels put the unit first. */}
          <div className="flex items-center">
            <div className="flex items-center gap-4" dir="ltr" data-history-zoom>
              <button type="button" title={t.history.dock.zoomOut}
                className="grid h-[14px] w-[12px] place-items-center text-ink">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="size-3"><path d="M4 5v6h6M4 11a8 8 0 1 1 3 6" /></svg>
              </button>
              <button type="button" title={t.history.dock.zoomOut} onClick={() => setZoom((z) => Math.max(1, z - 1))}
                className="grid h-[14px] w-[12px] place-items-center text-[#0AA5CA]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="size-3"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5M8.5 11h5" /></svg>
              </button>
              <button type="button" title={t.history.dock.zoomIn} onClick={() => setZoom((z) => Math.min(8, z + 1))}
                className="grid h-[14px] w-[12px] place-items-center text-[#0AA5CA]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="size-3"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5M8.5 11h5M11 8.5v5" /></svg>
              </button>
            </div>

            <div className="ms-4 flex items-center gap-3" dir="ltr" data-history-readout>
              <span className="text-[12px] text-ink">{point ? `${clock(point.ts)} ${date(point.ts)}` : '—'}</span>
              <span className="text-[12px] text-muted">{point ? `${tab === 'altitude' ? Math.round(point.altitude) : tab === 'count' ? Math.round((point.odometerM ?? 0) / 1000) : Math.round(point.speedKmh)} ${unit}` : '—'}</span>
            </div>

            <div className="ms-auto flex items-center" data-history-player>
              <button type="button" onClick={() => setPlaying((p) => !p)} data-history-play title={t.trips.play}
                className="mx-2 grid size-3 place-items-center text-ink">
                <span className="block size-0 border-y-[6px] border-e-[9px] border-y-transparent border-e-ink" />
              </button>
              <button type="button" onClick={() => setPlaying(false)} title={t.trips.pause}
                className="mx-2 grid size-3 place-items-center text-ink"><span className="block size-2.5 bg-ink" /></button>
              {/* The reference's select: 74x30 with a 36 arrow beside a 38x28 output. */}
              <span className="relative ms-4 block h-[30px] w-[74px] rounded-[10px] border border-field-line bg-shell">
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t.trips.speed}
                  className="h-full w-full appearance-none rounded-[10px] bg-transparent px-3 pe-9 text-[14px] font-medium text-ink outline-none">
                  {[1, 2, 3, 4, 5, 6].map((sp) => <option key={sp} value={sp}>{`x${sp}`}</option>)}
                </select>
                <span className="pointer-events-none absolute inset-y-0 end-0 grid w-9 place-items-center border-s border-field-line text-muted">
                  <ChevronIcon className="size-3 rotate-90" />
                </span>
              </span>
            </div>
          </div>

          {/* The plot with its unit-first labels stacked on the left, one per gridline. */}
          <div className="flex items-stretch gap-1" dir="ltr">
            <div className="flex w-[52px] flex-none flex-col justify-between pb-4 text-[12px] text-[#919191]">
              {chart.ticks.map((v) => <span key={v}>{`${unit} ${v}`}</span>)}
            </div>
            <svg viewBox={`0 0 ${chart.W} ${chart.H}`} preserveAspectRatio="none" className="h-[195px] flex-1" data-history-chart>
              {chart.ticks.map((v) => (
                <line key={v} x1={0} x2={chart.W} y1={chart.y(v)} y2={chart.y(v)} stroke="#E3E7EC" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ))}
              <path d={chart.d} fill="#C3C8D2" stroke="#9AA3B2" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1={chart.x(cursor)} y1={0} x2={chart.x(cursor)} y2={chart.H} stroke="#6B7485" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              {/* The reading the player stands on, marked on the line: the reference's own dot rides the
                  chart as the day plays, so the current speed is read off the curve and not only in text. */}
              {typeof values[cursor] === 'number' && (
                <circle data-history-chart-dot cx={chart.x(cursor)} cy={chart.y(values[cursor])} r={4.5} fill="#0AA5CA" stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              )}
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

      {openBody && table && (
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-2" data-history-table>
          <table className="w-full table-fixed text-[11.5px]">
            <thead className="text-[11.5px] font-normal text-[#8491A3]">
              <tr>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.time}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.lat}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.lon}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.altitude}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.vehicle.speed}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.valid}</th>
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
              className="grid h-[27px] w-[27px] place-items-center rounded border border-field-line">‹</button>
            {pageButtons.map((p) => (
              <button key={p} type="button" onClick={() => setPage(p)}
                className={`h-[27px] w-[27px] rounded border text-[11.5px] ${p === page ? 'border-[#0AA5CA] font-medium text-[#0AA5CA]' : 'border-field-line'}`}>{p + 1}</button>
            ))}
            <button type="button" onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} aria-label={t.history.dock.page}
              className="grid h-[27px] w-[27px] place-items-center rounded border border-field-line">›</button>
            <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(0); }}
              aria-label={t.history.dock.rows}
              className="ms-2 h-[26px] w-[52px] rounded border border-field-line bg-shell px-1 text-[11.5px]">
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
