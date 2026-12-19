'use client';

import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay, HistorySegment } from '@/lib/history';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS } from '../map/layers';
import { MapAttribution } from '../map/MapAttribution';

interface Props {
  day: HistoryDay | null;
  selected: number | null;
  onSelect: (index: number) => void;
  /** The reading the dock's player is standing on, drawn as a moving dot on the route. */
  cursor: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

/** The station pin: the reference's own 32x32 disc, #1cb4d9, with the station number in white 12px. */
const pinIcon = (n: number) => L.divIcon({
  className: '',
  html: `<div style="display:grid;place-items:center;width:32px;height:32px;border-radius:9999px;background:#1cb4d9;color:#fff;font:500 12px/1 system-ui;box-shadow:0 2px 6px rgba(10,21,48,.35)">${n}</div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

/**
 * The day on the map: one route line and a numbered pin per station.
 *
 * The route is the platform's own blue (#0000FF, 3px), not the brand colour, because that is what the
 * reference draws and the client reads the two screens against each other. The pins carry the same
 * numbers as the cards' timeline badges, and a pin is only drawn for a station that has a number: the
 * start of the trip is unnumbered in the reference and unnumbered here.
 */
export default function HistoryMap({ day, selected, onSelect, cursor }: Props) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const drawn = useRef<L.FeatureGroup | undefined>(undefined);
  const pins = useRef(new Map<number, L.Marker>());
  const cursorDot = useRef<L.CircleMarker | undefined>(undefined);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, maxZoom: 22, attributionControl: false });
    const dropCredit = () => m.getContainer().querySelectorAll('.leaflet-control-attribution').forEach((n) => n.remove());
    dropCredit();
    m.on('layeradd', dropCredit);
    m.fitBounds(SAUDI_BOUNDS);
    addMapLayer(m, DEFAULT_MAP_LAYER);
    map.current = m;
    return () => { m.remove(); map.current = undefined; };
  }, []);

  // The route and the pins, redrawn whenever the day changes.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    drawn.current?.remove();
    pins.current.clear();
    const group = L.featureGroup().addTo(m);
    drawn.current = group;
    if (!day || day.route.length === 0) return;

    L.polyline(day.route.map((p) => [p.lat, p.lon] as [number, number]), {
      color: '#0000FF', weight: 3, opacity: 1, interactive: false, className: 'history-route',
    }).addTo(group);

    for (const s of day.segments) {
      if (s.kind === 'start') continue; // the reference leaves the start of the trip unnumbered
      const marker = L.marker([s.start.lat, s.start.lon], { icon: pinIcon(s.index), keyboard: true })
        .addTo(group)
        .bindPopup(popupHtml(s, t), { closeButton: true, autoPan: true });
      marker.on('click', () => selectRef.current(s.index));
      pins.current.set(s.index, marker);
    }
    m.fitBounds(group.getBounds().pad(0.15));
  }, [day, t]);

  // Selecting a record on the panel brings the map to it, the way the reference zooms to the stretch.
  useEffect(() => {
    const m = map.current;
    if (!m || selected === null || !day) return;
    const s = day.segments.find((x) => x.index === selected);
    if (!s) return;
    const corners = L.latLngBounds([s.start.lat, s.start.lon], [s.end.lat, s.end.lon]);
    if (corners.isValid()) m.fitBounds(corners.pad(0.4), { maxZoom: 17 });
    pins.current.get(s.index)?.openPopup();
  }, [selected, day]);

  // The player's dot: one reading at a time, on the same route the chart walks.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const p = day?.route[Math.min(cursor, (day?.route.length ?? 1) - 1)];
    if (!p) { cursorDot.current?.remove(); cursorDot.current = undefined; return; }
    if (!cursorDot.current) {
      cursorDot.current = L.circleMarker([p.lat, p.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#0AA5CA', fillOpacity: 1 }).addTo(m);
    } else {
      cursorDot.current.setLatLng([p.lat, p.lon]);
    }
  }, [cursor, day]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" data-history-map />
      <MapAttribution html={MAP_LAYERS[DEFAULT_MAP_LAYER].attribution} placement="bottom-end" />
    </div>
  );
}

/**
 * What the pin's popup says: the reference's own ten rows, in its own order - the address, the two
 * coordinates, the time, the driver, the distance, the two durations, the top speed and the engine
 * hours - at the reference's ~322px width. The rows we have no data for are a dash, never a zero.
 */
function popupHtml(s: HistorySegment, t: ReturnType<typeof useT>): string {
  const d = t.history.cardDuration;
  const moving = d(Math.floor(s.movingSec / 3600), Math.floor((s.movingSec % 3600) / 60), s.movingSec % 60);
  const stopped = d(Math.floor(s.stoppedSec / 3600), Math.floor((s.stoppedSec % 3600) / 60), s.stoppedSec % 60);
  const when = s.startedAt === s.endedAt
    ? `${clock(s.startedAt)} ${date(s.startedAt)}`
    : `${clock(s.startedAt)} – ${clock(s.endedAt)} ${date(s.startedAt)}`;
  const row = (label: string, value: string, ltr = false) =>
    `<div style="display:flex;justify-content:space-between;gap:12px;height:18px;line-height:18px"><span style="color:#6b7485">${label}</span><span${ltr ? ' dir="ltr" style="unicode-bidi:isolate"' : ''}>${value}</span></div>`;
  return `<div style="width:322px;font:12px/1.5 system-ui;direction:${document.documentElement.dir};color:#30313d">
    <div style="font-weight:500;margin-bottom:4px">${s.index} · ${t.history.kinds[s.kind]}</div>
    ${row(t.popup.address, '—')}
    ${row(t.history.dock.lat, s.start.lat.toFixed(6), true)}
    ${row(t.history.dock.lon, s.start.lon.toFixed(6), true)}
    ${row(t.popup.time, when, true)}
    ${row(t.popup.driver, '—')}
    ${row(t.history.distance, `${(s.distanceM / 1000).toFixed(2)} ${t.history.kmUnit}`)}
    ${row(t.history.moving, moving)}
    ${row(t.history.stopped, stopped)}
    ${row(t.history.maxSpeed, `${Math.round(s.maxSpeedKmh)} ${t.history.kphUnit}`)}
    ${row(t.widgets.engineHours, '—')}
  </div>`;
}
