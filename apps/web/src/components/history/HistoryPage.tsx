'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { fetchHistory, HistoryDay, HistoryEvent } from '@/lib/history';
import { useT } from '@/lib/i18n';
import { fromZone, zoneParts } from '@/lib/time-zone';
import type { Vehicle } from '@/lib/types';
import { vehiclesOnce } from '@/lib/use-vehicles';
import { HistoryPanel, DEFAULT_STOP_SEC } from './HistoryPanel';
import { HistoryDock } from './HistoryDock';

// Leaflet touches `window`, so the day only draws in the browser.
const HistoryLayer = dynamic(() => import('./HistoryLayer').then((m) => m.HistoryLayer), { ssr: false });

/** One list, reused: a fresh [] on every render would re-run the map's drawing effect for nothing. */
const NO_EVENTS: HistoryEvent[] = [];

/**
 * The Riyadh day that contains an instant: midnight to 23:59 on the platform's clock, not on the
 * clock of the laptop that opened the screen. A phone in Cairo must open on the same day, and the
 * same instants, as the office in Riyadh.
 */
const riyadhDay = (now: Date) => {
  const p = zoneParts(now);
  return { from: fromZone(p.year, p.month, p.day, 0, 0), to: fromZone(p.year, p.month, p.day, 23, 59) };
};

const today = () => riyadhDay(new Date());

/**
 * The window the row menu asks for: the platform's own history link carries a template (today,
 * yesterday, the last hour), so the screen opens on that day without the operator picking it.
 */
function windowOf(template: string | null): { from: Date; to: Date } {
  const now = new Date();
  const day = riyadhDay(now);
  if (template === 'hour') return { from: new Date(now.getTime() - 3_600_000), to: now };
  if (template === 'yesterday') {
    // The day before, still as a Riyadh day: its own midnight to the last minute before today's.
    const from = new Date(day.from.getTime() - 86_400_000);
    return { from, to: new Date(day.from.getTime() - 60_000) };
  }
  return day;
}

/**
 * The history screen: the panel over the map.
 *
 * The panel reloads by itself when the device, the range, the stop threshold or the switch changes,
 * and the button reloads on demand, so an operator can pick a range and see it without hunting for
 * the button. A range that runs backwards is refused here, before any request, with a sentence that
 * says what is wrong - the platform's own screen commits it silently.
 */
export function HistoryPage() {
  const t = useT();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const params = useSearchParams();
  const wantedDevice = params.get('device') ?? params.get('vehicle');
  const [vehicleId, setVehicleId] = useState(() => wantedDevice ?? '');
  const [range, setRange] = useState(() => {
    const from = params.get('from');
    const to = params.get('to');
    if (from && to) return { from: new Date(from), to: new Date(to) };
    return windowOf(params.get('template'));
  });
  const [stopSec, setStopSec] = useState(DEFAULT_STOP_SEC);
  const [includeInvalid, setIncludeInvalid] = useState(true);
  const [data, setData] = useState<HistoryDay | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noDevice, setNoDevice] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const [panelMax, setPanelMax] = useState<number | null>(null);
  // Whether the strip under the map is put away. The vehicle panel above it stays open: the two are
  // separate, and folding the strip leaves one small button in the bottom-left corner to bring it back.
  const [stripAway, setStripAway] = useState(false);
  /** The vehicle panel's own fold, the way the vehicles screen folds its panel. */
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  /** The player is walking the day: the map follows it, as the reference does. */
  const [playing, setPlaying] = useState(false);
  const request = useRef(0);

  // Load vehicle choices only. A URL-provided device stays selected from initial state; without one, the operator chooses.
  useEffect(() => {
    vehiclesOnce().then(setVehicles).catch(() => setVehicles([]));
  }, []);

  const backwards = range.to < range.from;

  useEffect(() => { setSelected(null); }, [vehicleId, range.from, range.to, stopSec, includeInvalid]);

  // The panel stops above the dock, measured from the page rather than guessed: the dock is only there
  // once a day is loaded, and its height changes with the table.
  useEffect(() => {
    const measure = () => {
      // The dock starts beside the panel column, not under it: only when the two overlap across the
      // page does the dock's top edge cap the panel. Measured, because the dock is only there once a
      // day is loaded and its height changes with the table.
      const dock = document.querySelector('[data-history-dock]') as HTMLElement | null;
      const panel = document.querySelector('[data-history-panel]') as HTMLElement | null;
      let floor = window.innerHeight - 12;
      if (dock) {
        const dr = dock.getBoundingClientRect();
        const pr = panel?.getBoundingClientRect();
        const overlaps = pr ? Math.min(pr.right, dr.right) - Math.max(pr.left, dr.left) > 0 : true;
        if (overlaps) floor = dr.top - 8;
      }
      // Beside the dock the panel runs the page's full height, as the reference's does: 12 top, 12 foot.
      setPanelMax(Math.max(240, Math.round(floor - 12)));
    };
    measure();
    const dock = document.querySelector('[data-history-dock]');
    const observer = new ResizeObserver(measure);
    if (dock) observer.observe(dock);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [data]);

  useEffect(() => {
    const id = ++request.current;
    if (!vehicleId) {
      setData(null);
      setLoading(false);
      setError(null);
      setPlaying(false);
      return;
    }
    if (backwards) { setError(t.history.backwards); setLoading(false); return; }
    setError(null);
    setLoading(true);
    fetchHistory(vehicleId, range.from, range.to, stopSec, includeInvalid)
      .then((day) => { if (request.current === id) setData(day); })
      .catch(() => { if (request.current === id) { setData(null); setError(t.history.backwards); } })
      .finally(() => { if (request.current === id) setLoading(false); });
  }, [vehicleId, range.from, range.to, stopSec, includeInvalid, reloadToken, backwards, t]);

  const show = useCallback(() => {
    if (!vehicleId) { setNoDevice(true); return; }
    setNoDevice(false);
    setReloadToken((n) => n + 1);
  }, [vehicleId]);

  return (
    <div className="relative h-full overflow-hidden">
      {/* The day, drawn on the shell's own map: the fleet's tiles, centre and cars are the ones the
          vehicles screen left, and the route is laid over them. */}
      <HistoryLayer day={data} events={data?.events ?? NO_EVENTS} selected={selected} onSelect={setSelected} cursor={cursor} playing={playing} />
      <HistoryPanel
        vehicles={vehicles}
        vehicleId={vehicleId}
        onVehicle={(id) => {
          setVehicleId(id);
          setNoDevice(false);
          if (!id) {
            setData(null);
            setSelected(null);
            setPlaying(false);
            setCursor(0);
            setStripAway(false);
          }
        }}
        from={range.from}
        to={range.to}
        onRange={(from, to) => setRange({ from, to })}
        stopSec={stopSec}
        onStop={setStopSec}
        includeInvalid={includeInvalid}
        onInvalid={setIncludeInvalid}
        onShow={show}
        onClear={() => { setData(null); setSelected(null); }}
        loading={loading}
        error={error}
        noDevice={noDevice}
        data={data}
        selected={selected}
        onSelect={setSelected}
        maxHeight={panelMax}
        collapsed={panelCollapsed}
        onCollapsed={setPanelCollapsed}
      />
      {/* The strip is put away by hiding it, not by unmounting it: the player's clock lives inside the
          dock, so destroying the dock stopped the playback. */}
      {vehicleId && data && data.segments.length > 0 && (
        <div className={stripAway ? 'hidden' : undefined} data-history-dock-host>
          <HistoryDock day={data} cursor={cursor} onCursor={setCursor} onPlaying={setPlaying} onClear={() => { setData(null); setSelected(null); }} onAway={() => setStripAway(true)} panelCollapsed={panelCollapsed} />
        </div>
      )}
      {/* The strip is put away: one button in the bottom-left corner, clear of the map's compass and its
          credit line, brings it back. Its glyph is the strip itself, not the screen's clock. */}
      {stripAway && vehicleId && data && data.segments.length > 0 && (
        <button type="button" onClick={() => setStripAway(false)} title={t.history.open} aria-label={t.history.open}
          data-history-strip-away
          className="absolute end-3 bottom-3 z-[1000] grid size-[35px] place-items-center rounded-[10px] bg-shell text-[#0AA5CA] shadow-[0_5px_15px_rgba(0,0,0,.08),0_15px_35px_rgba(60,66,87,.2)]">
          {/* The reference's own folded control: a 35x35 white square, 12px off the corner, carrying the
              chart glyph - the strip it brings back. */}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-[19px]">
            <path d="M4 4v15.5h16" />
            <path d="M7.5 15.5 11.5 11l3 3 4.5-6" />
          </svg>
        </button>
      )}
    </div>
  );
}
