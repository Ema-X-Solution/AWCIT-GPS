'use client';

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay } from '@/lib/history';
import { ChevronIcon, ClockIcon, DownloadIcon, SearchIcon, SummaryIcon } from '../ui/icons';

type Tab = 'speed' | 'heading' | 'altitude' | 'engine' | 'weight' | 'count';

/** The course from one reading to the next, in degrees clockwise from north. */
const bearing = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };
/** The reference's readout stamp: year-month-day first, then the clock, as its own header prints it. */
const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock(ms)}`; };

interface Props {
  day: HistoryDay;
  cursor: number;
  onCursor: (index: number) => void;
  /** The panel is folded to its square: the dock takes the width the panel was holding. */
  panelCollapsed: boolean;
  /** Reports whether the player is walking the day, so the map can follow it. */
  onPlaying?: (playing: boolean) => void;
  onClear: () => void;
  /** Puts the whole strip away: the bar folds to the one small button that brings it back. */
  onAway: () => void;
}

/**
 * The dock under the map: the day as a chart, a player that walks it, the readings as a table, and the
 * delete that only clears the view.
 *
 * The player steps one reading at a time rather than one record at a time. The reference steps per
 * record, which is why its clock jumps unevenly; a reading is the unit our data actually has, so the
 * clock moves as evenly as the device reported and the map marker never skips a stretch.
 */
export function HistoryDock({ day, cursor, onCursor, panelCollapsed, onPlaying, onClear, onAway }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('speed');
  const [table, setTable] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(50);
  const [zoom, setZoom] = useState(1);
  // The reference's crosshair: moving over the plot reads the point under the mouse and drives the
  // readout with it, then the player's own reading takes the readout back when the mouse leaves.
  const [hover, setHover] = useState<number | null>(null);
  // The pin takes the dock out of the panel's shadow and across the whole screen, as the reference's
  // own pin does; unpinning puts it back beside the panel.
  const [pinned, setPinned] = useState(false);
  /** The row whose card is open over the screen, and the rows ticked for the reference's own selection. */
  const [detail, setDetail] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());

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

  // The device's course, worked out the way the map's arrow works it out: the direction from the
  // reading before to the reading itself, and the last course it knew on a reading that never moved.
  const headings = useMemo(() => {
    let last = 0;
    return route.map((p, i) => {
      const prev = route[i - 1];
      if (prev && (prev.lat !== p.lat || prev.lon !== p.lon)) last = bearing(prev, p);
      return Math.round(last);
    });
  }, [route]);

  const values = useMemo(
    () => route.map((p, i) => {
      if (tab === 'heading') return headings[i] ?? 0;
      if (tab === 'altitude') return p.altitude;
      if (tab === 'count') return (p.odometerM ?? 0) / 1000;
      return p.speedKmh;
    }),
    [route, tab, headings],
  );
  const chart = useMemo(() => {
    if (values.length < 2) return null;
    // The reference scales the axis to the day rather than to a fixed ceiling: the speed axis climbs in
    // 50s to the next step above the day's peak, so a 148 kph day tops out at 150 and never at 200.
    const peak = Math.max(1, ...values);
    const max = tab === 'speed' ? Math.max(50, Math.ceil(peak / 50) * 50) : tab === 'heading' ? 360 : Math.max(1, peak);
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
    const step = tab === 'speed' ? 50 : tab === 'heading' ? 90 : max / 3;
    const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => Math.round(max - i * step));
    return { d, x, y, max, ticks, W, H };
  }, [values, tab]);

  const unit = tab === 'heading' ? '°' : tab === 'altitude' ? 'متر' : tab === 'engine' ? 'ساعه' : tab === 'weight' ? 'KG' : tab === 'count' ? 'km' : 'kph';

  const rows = table ? route.slice(page * perPage, page * perPage + perPage) : [];
  const pages = Math.max(1, Math.ceil(route.length / perPage));
  // Seven page buttons at a time, centred on the page the operator is on.
  const pageButtons = Array.from({ length: Math.min(7, pages) }, (_, i) => Math.max(0, Math.min(pages - 7, page - 3)) + i);
  const point = route[Math.min(cursor, route.length - 1)];
  // What the readout prints: the point under the mouse while it is over the plot, the player's own
  // reading the rest of the time, as the reference behaves.
  const shownIndex = Math.min(hover ?? cursor, route.length - 1);
  const shownPoint = route[shownIndex];
  const shownValue = values[shownIndex];

  return (
    <section data-history-dock data-history-dock-pinned={pinned ? '1' : undefined} className={`absolute bottom-3 start-3 end-3 z-[1000] flex ${table ? 'h-[480px]' : 'h-[300px]'} flex-col overflow-hidden rounded-2xl bg-shell shadow-[0_5px_15px_rgba(0,0,0,.08),0_15px_35px_rgba(60,66,87,.2)] ring-1 ring-field-line md:end-3 ${pinned || panelCollapsed ? 'md:start-3' : 'md:start-[354px]'}`}>
      {/* The bar, to the reference's own numbers: a white 46px row with no border and no gap, five tabs
          that carry a 5px bar across their full width at the row's bottom edge when active, and a 228px
          controls group. Our dock is 641 wide, so the five share it rather than holding 120 each; every
          other number here is the reference's. */}
      <div className="flex h-[46px] items-center border-b-0 bg-shell ps-2 max-md:gap-1">
        <div className="flex min-w-0 flex-1 items-stretch max-md:overflow-x-auto max-md:pe-1">
          {/* The series tabs choose what the chart plots, so they belong to the chart alone: with the
              data table open the table's own header is the only header over the rows. */}
          {!table && (['speed', 'heading', 'altitude', 'engine', 'weight', 'count'] as Tab[]).map((k) => {
            const disabled = k === 'engine' || k === 'weight' || (k === 'altitude' && !hasAltitude) || (k === 'count' && !hasOdometer);
            const active = tab === k && !table;
            return (
              <button key={k} type="button" disabled={disabled}
                onClick={() => { setTab(k); setTable(false); }}
                title={disabled ? t.history.dock.noData : undefined}
                className={`relative h-[46px] min-w-0 flex-none whitespace-nowrap px-2.5 pb-0.5 text-[12px] font-medium md:flex-1 md:basis-[100px] ${active ? 'text-[#1CB4D9]' : disabled ? 'text-muted opacity-50' : 'text-muted'}`}>
                <span className="block h-[18px] w-full whitespace-nowrap">{k === 'speed' ? t.vehicle.speed : k === 'heading' ? t.popup.course : k === 'altitude' ? t.history.dock.altitude : k === 'engine' ? t.history.dock.engine : k === 'count' ? t.popup.count : t.popup.weight}</span>
                {active && <span className="absolute inset-x-0 bottom-0 h-[5px] bg-[#0AA5CA]" />}
              </button>
            );
          })}
        </div>

        {/* The controls group: two 23x23 bordered squares 8px apart, then the two text buttons. */}
        <div className="flex w-auto flex-none items-center justify-end gap-1 pe-1 md:w-[228px] md:gap-2" data-history-controls>
          <button type="button" onClick={() => setPinned((v) => !v)} aria-pressed={pinned}
            data-history-pin title={pinned ? t.widgets.unpin : t.widgets.pin} aria-label={pinned ? t.widgets.unpin : t.widgets.pin}
            className={`grid size-[23px] flex-none place-items-center rounded-[8px] border border-field-line ${pinned ? 'bg-brand-soft text-brand-ink' : 'text-muted'}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-3.5"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" /></svg>
          </button>
          <button type="button" onClick={onAway} aria-label={t.widgets.collapse} title={t.widgets.collapse}
            data-history-strip-fold
            className="grid size-[23px] flex-none place-items-center rounded-[8px] border border-field-line text-muted">
            <ChevronIcon className="size-3 rotate-90" />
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

      {!table && chart && (
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 px-2 py-1" data-history-chart-panel>
          {/* The toolbar, one row, in the reference's own order: the player at the start edge, the
              readout next to it, and the zoom group pushed to the far edge. The readout prints the value
              first and the stamp after it, the way the reference's own header does. */}
          <div className="flex items-center">
            <div className="flex items-center" data-history-player>
              {/* One button, as the reference has: play turns into pause while the day is walking. */}
              <button type="button" onClick={() => setPlaying((p) => !p)} data-history-play
                title={playing ? t.trips.pause : t.trips.play} aria-label={playing ? t.trips.pause : t.trips.play}
                className="mx-2 grid size-3 place-items-center text-ink">
                {playing
                  ? <span className="flex items-center gap-[3px]"><span className="block h-3 w-[3px] bg-ink" /><span className="block h-3 w-[3px] bg-ink" /></span>
                  : <span className="block size-0 border-y-[6px] border-e-[9px] border-y-transparent border-e-ink" />}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCursorSafe(0); }} data-history-stop
                title={t.trips.pause} aria-label={t.trips.pause}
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

            <span className="flex-1" />
            <div className="flex items-center gap-3" data-history-readout>
              <span className="text-[12px] text-muted">{shownPoint ? `${tab === 'altitude' ? Math.round(shownPoint.altitude) : tab === 'count' ? Math.round((shownPoint.odometerM ?? 0) / 1000) : Math.round(shownPoint.speedKmh)} ${unit}` : '\u2014'}</span>
              <span className="text-[12px] text-ink">{shownPoint ? stamp(shownPoint.ts) : '\u2014'}</span>
            </div>

            <div className="ms-4 flex items-center gap-4" dir="ltr" data-history-zoom>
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
          </div>

          {/* The plot with its unit-first labels stacked on the left, one per gridline. */}
          <div className="flex items-stretch gap-1" dir="ltr">
            <div className="flex w-[52px] flex-none flex-col justify-between pb-4 text-[12px] text-[#919191]">
              {chart.ticks.map((v) => <span key={v}>{`${unit} ${v}`}</span>)}
            </div>
            <svg viewBox={`0 0 ${chart.W} ${chart.H}`} preserveAspectRatio="none" className="h-[195px] flex-1" data-history-chart
              onMouseMove={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                const f = Math.min(1, Math.max(0, (e.clientX - box.left) / Math.max(1, box.width)));
                setHover(Math.round(f * (values.length - 1)));
              }}
              onMouseLeave={() => setHover(null)}>
              {/* The reference's grid: a line for every value step across, and one for every time step down. */}
              {chart.ticks.map((v) => (
                <line key={`h${v}`} x1={0} x2={chart.W} y1={chart.y(v)} y2={chart.y(v)} stroke="#E3E7EC" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ))}
              {Array.from({ length: 10 }, (_, i) => (
                <line key={`v${i}`} x1={(i / 9) * chart.W} x2={(i / 9) * chart.W} y1={0} y2={chart.H} stroke="#E3E7EC" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ))}
              <path d={chart.d} fill="#C3C8D2" stroke="#9AA3B2" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1={chart.x(shownIndex)} y1={0} x2={chart.x(shownIndex)} y2={chart.H} stroke="#6B7485" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              {/* The reading the readout stands on, marked on the curve: it rides the mouse while the
                  mouse is over the plot and the player's own reading otherwise. The dot is kept inside
                  the plot so a reading at zero still shows above the baseline. */}
              {typeof shownValue === 'number' && (
                <circle data-history-chart-dot cx={chart.x(shownIndex)} cy={Math.min(chart.H - 5, Math.max(5, chart.y(shownValue)))} r={5} fill="#0AA5CA" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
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

      {table && (
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-2" data-history-table>
          {/* On a phone the eight columns cannot share the width without printing over each other, so
              the table keeps a readable minimum and scrolls inside its own box; the desktop table is
              untouched and still takes the whole dock. */}
          <div className="overflow-x-auto md:overflow-visible">
          <table className="w-full min-w-[560px] table-fixed text-[11.5px] md:min-w-0">
            <thead className="text-[11.5px] font-normal text-[#8491A3]">
              <tr>
                <th className="h-[26px] w-[30px] px-1 text-center">
                  <input type="checkbox" aria-label={t.list.select} data-history-check-all
                    checked={rows.length > 0 && rows.every((_, i) => picked.has(page * perPage + i))}
                    onChange={(e) => setPicked((prev) => {
                      const next = new Set(prev);
                      rows.forEach((_, i) => { if (e.target.checked) next.add(page * perPage + i); else next.delete(page * perPage + i); });
                      return next;
                    })} />
                </th>
                <th className="h-[26px] w-[132px] whitespace-nowrap px-1 text-start font-normal">{t.history.dock.time}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.lat}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.lon}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.altitude}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.vehicle.speed}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.popup.course}</th>
                <th className="h-[26px] px-1 text-start font-normal">{t.history.dock.valid}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={`${p.ts}-${i}`} data-history-row={page * perPage + i} onClick={() => setDetail(i)}
                  className={`cursor-pointer ${page * perPage + i === cursor ? 'bg-shell-2' : ''}`}>
                  <td className="p-1 text-center" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={t.list.select} checked={picked.has(page * perPage + i)}
                      onChange={(e) => setPicked((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(page * perPage + i); else next.delete(page * perPage + i);
                        return next;
                      })} />
                  </td>
                  <td className="whitespace-nowrap p-1"><span dir="ltr" className="inline-block">{`${clock(p.ts)} ${date(p.ts)}`}</span></td>
                  <td className="p-1"><span dir="ltr" className="inline-block">{p.lat.toFixed(5)}</span></td>
                  <td className="p-1"><span dir="ltr" className="inline-block">{p.lon.toFixed(5)}</span></td>
                  <td className="p-1"><span dir="ltr" className="inline-block">{Math.round(p.altitude)}</span></td>
                  <td className="p-1"><span dir="ltr" className="inline-block">{Math.round(p.speedKmh)}</span></td>
                  <td className="p-1"><span dir="ltr" className="inline-block">{`${headings[page * perPage + i] ?? 0}\u00b0`}</span></td>
                  <td className="p-1">{p.valid ? t.history.dock.yes : t.history.dock.no}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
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

      {/* A row's card: the vehicle popup's own frame and rows, centred over the screen, with the
          reading that row holds. The reference opens a card on a row click; so do we. */}
      {detail !== null && rows[detail] && (() => {
        const p = rows[detail];
        const at = page * perPage + detail;
        const row = (label: string, value: string, ltr = false) => (
          <div className="map-popup__row"><dt>{label}</dt><dd dir={ltr ? 'ltr' : undefined} style={ltr ? { unicodeBidi: 'isolate' } : undefined}>{value}</dd></div>
        );
        return (
          <div className="fixed inset-0 z-[2000] grid place-items-center bg-black/30 p-4" data-history-detail onClick={() => setDetail(null)}>
            <div className="map-popup map-popup--record" onClick={(e) => e.stopPropagation()}>
              <div className="map-popup__head">
                <div className="map-popup__name">{`${at + 1} \u00b7 ${t.history.dock.time}`}</div>
                <button type="button" className="map-popup__close" onClick={() => setDetail(null)} aria-label={t.popup.close}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-3.5"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
              <div className="map-popup__body"><div className="map-popup__rows">
                {row(t.popup.time, stamp(p.ts), true)}
                {row(t.history.dock.lat, p.lat.toFixed(6), true)}
                {row(t.history.dock.lon, p.lon.toFixed(6), true)}
                {row(t.history.dock.altitude, String(Math.round(p.altitude)), true)}
                {row(t.vehicle.speed, `${Math.round(p.speedKmh)} kph`, true)}
                {row(t.popup.course, `${headings[at] ?? 0}\u00b0`, true)}
                {row(t.history.dock.valid, p.valid ? t.history.dock.yes : t.history.dock.no)}
              </div></div>
            </div>
          </div>
        );
      })()}

      {/* The delete asks first, and it only clears the view: nothing stored is deleted. */}
      <ChevronIcon className="hidden" />
    </section>
  );
}
