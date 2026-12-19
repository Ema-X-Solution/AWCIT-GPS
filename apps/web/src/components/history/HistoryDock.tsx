'use client';

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay } from '@/lib/history';
import { ChevronIcon, TrashIcon } from '../ui/icons';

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
  const [confirm, setConfirm] = useState(false);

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
    const max = Math.max(1, ...values);
    const min = tab === 'altitude' ? Math.min(...values) : 0;
    const span = Math.max(1, max - min);
    const W = 1000, H = 100;
    const x = (i: number) => (i / (values.length - 1)) * W;
    const y = (v: number) => H - ((v - min) / span) * H;
    const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    return { d, x, y, max, min };
  }, [values, tab]);

  const rows = table ? route.slice(page * perPage, page * perPage + perPage) : [];
  const pages = Math.max(1, Math.ceil(route.length / perPage));
  const point = route[Math.min(cursor, route.length - 1)];

  return (
    <section data-history-dock className="absolute bottom-3 start-3 end-3 z-[1000] flex flex-col overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line md:end-[calc(0.75rem+var(--nav-extra))]">
      {/* The bar: the tabs, the two modes, and the delete that clears the view */}
      <div className="flex h-[46px] items-center gap-2 border-b border-line px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {(['speed', 'altitude', 'engine', 'weight'] as Tab[]).map((k) => {
            const disabled = k === 'engine' || k === 'weight' || (k === 'altitude' && !hasAltitude);
            return (
              <button key={k} type="button" disabled={disabled} onClick={() => setTab(k)}
                title={disabled ? t.history.dock.noData : undefined}
                className={`h-[46px] shrink-0 px-2 text-[12px] ${tab === k ? 'border-b border-[#DDE3E8] font-medium text-[#1CB4D9]' : disabled ? 'text-ink-dim opacity-50' : 'text-ink-dim'}`}>
                {k === 'speed' ? t.vehicle.speed : k === 'altitude' ? t.history.dock.altitude : k === 'engine' ? t.widgets.engineHours : t.widgets.weight}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => setTable((v) => !v)} data-history-table-toggle
          className={`h-[24px] rounded-lg border px-2 text-[11.5px] ${table ? 'border-[#0AA5CA] font-medium text-ink' : 'border-line text-ink-dim'}`}>
          {t.history.dock.data}
        </button>
        <button type="button" onClick={() => setConfirm(true)} title={t.history.dock.delete} aria-label={t.history.dock.delete}
          data-history-delete
          className="grid size-8 place-items-center rounded-lg text-red-500 hover:bg-shell-2">
          <TrashIcon className="size-4" />
        </button>
      </div>

      {!table && chart && (
        <div className="flex flex-col gap-1 p-2">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setPlaying((p) => !p)} data-history-play
              className="grid size-7 place-items-center rounded-lg bg-shell-2 text-ink">
              {playing ? '■' : '▶'}
            </button>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t.trips.speed}
              className="h-[26px] rounded-lg border border-line bg-shell px-1 text-[11.5px] text-ink">
              {[1, 2, 3, 4, 5, 6].map((s) => <option key={s} value={s}>{`x${s}`}</option>)}
            </select>
            <span className="text-[11.5px] text-ink-dim" dir="ltr">
              {point ? `${date(point.ts)} ${clock(point.ts)}` : '—'}
            </span>
            <span className="ms-auto text-[12px] font-medium text-ink">
              {point ? `${tab === 'altitude' ? Math.round(point.altitude) : Math.round(point.speedKmh)} ${tab === 'altitude' ? 'm' : t.vehicle.kmh}` : '—'}
            </span>
          </div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="h-[120px] w-full" data-history-chart>
            <path d={chart.d} fill="none" stroke="#0AA5CA" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            <line x1={chart.x(cursor)} y1="0" x2={chart.x(cursor)} y2="100" stroke="#6B7485" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            <circle cx={chart.x(cursor)} cy={chart.y(values[Math.min(cursor, values.length - 1)])} r="3" fill="#0AA5CA" />
          </svg>
        </div>
      )}

      {table && (
        <div className="max-h-[220px] overflow-auto p-2" data-history-table>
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
          <div className="mt-2 flex items-center gap-2 text-[11.5px] text-ink-dim">
            <button type="button" onClick={() => setPage((n) => Math.max(0, n - 1))} className="rounded px-2 py-1 ring-1 ring-line">‹</button>
            <span dir="ltr">{`${page + 1} / ${pages}`}</span>
            <button type="button" onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} className="rounded px-2 py-1 ring-1 ring-line">›</button>
            <span className="ms-auto">{t.history.dock.rows}</span>
            <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(0); }}
              className="h-[24px] rounded border border-line bg-shell px-1">
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        </div>
      )}

      {/* The delete asks first, and it only clears the view: nothing stored is deleted. */}
      {confirm && (
        <div className="absolute inset-0 z-[1200] grid place-items-center bg-black/30 p-4" data-history-confirm>
          <div className="w-[320px] rounded-xl bg-shell p-3 shadow-2xl ring-1 ring-line">
            <h3 className="text-[13px] font-semibold text-ink">{t.history.dock.deleteTitle}</h3>
            <p className="mt-1 text-[12px] text-ink-dim">{t.history.dock.deleteBody}</p>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConfirm(false)} data-history-confirm-cancel
                className="h-[30px] rounded-lg px-3 text-[12px] text-ink-dim ring-1 ring-line">{t.history.dock.deleteCancel}</button>
              <button type="button" onClick={() => { setConfirm(false); onClear(); }} data-history-confirm-ok
                className="h-[30px] rounded-lg bg-red-500 px-3 text-[12px] font-medium text-white">{t.history.dock.deleteOk}</button>
            </div>
          </div>
        </div>
      )}
      <ChevronIcon className="hidden" />
    </section>
  );
}
