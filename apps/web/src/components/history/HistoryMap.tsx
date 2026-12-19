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

/** The station pin: the platform's own shape, a teal disc with the station number in white. */
const pinIcon = (n: number) => L.divIcon({
  className: '',
  html: `<div style="display:grid;place-items:center;width:26px;height:26px;border-radius:9999px;background:#1B99BD;color:#fff;font:600 12px/1 system-ui;box-shadow:0 2px 6px rgba(10,21,48,.35);border:2px solid #fff">${n}</div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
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

/** What the pin's popup says: the same numbers the card carries, for the stretch it belongs to. */
function popupHtml(s: HistorySegment, t: ReturnType<typeof useT>): string {
  const title = t.history.kinds[s.kind];
  const moving = t.widgets.duration(Math.floor(s.movingSec / 3600), Math.floor((s.movingSec % 3600) / 60), s.movingSec % 60);
  const stopped = t.widgets.duration(Math.floor(s.stoppedSec / 3600), Math.floor((s.stoppedSec % 3600) / 60), s.stoppedSec % 60);
  const row = (label: string, value: string) =>
    `<div style="display:flex;justify-content:space-between;gap:12px"><span style="color:#6b7485">${label}</span><span>${value}</span></div>`;
  return `<div style="min-width:200px;font:12px/1.6 system-ui;direction:${document.documentElement.dir}">
    <div style="font-weight:600;margin-bottom:4px">${s.index} · ${title}</div>
    <div style="color:#6b7485;margin-bottom:6px"><span dir="ltr" style="unicode-bidi:isolate;display:inline-block">${clock(s.startedAt)} – ${clock(s.endedAt)}</span></div>
    ${row(t.history.distance, `${(s.distanceM / 1000).toFixed(2)} ${t.trips.km}`)}
    ${row(t.history.maxSpeed, `${Math.round(s.maxSpeedKmh)} ${t.vehicle.kmh}`)}
    ${row(s.kind === 'parking' ? t.history.stopped : t.history.moving, s.kind === 'parking' ? stopped : moving)}
    ${row(t.widgets.engineHours, '—')}
  </div>`;
}
