'use client';

import L from 'leaflet';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import type { HistoryDay, HistoryPoint, HistorySegment } from '@/lib/history';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS } from '../map/layers';
import { MapAttribution } from '../map/MapAttribution';

interface Props {
  day: HistoryDay | null;
  selected: number | null;
  onSelect: (index: number) => void;
  /** The reading the dock's player is standing on, drawn as a moving dot on the route. */
  cursor: number;
  /** The player is walking the day: the map follows the reading and zooms with it. */
  playing: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

/**
 * The reference's own teardrop pin: a 32x32 balloon whose point sits on the place, a white mark inside.
 * The stations carry their number in it; the trip's first point carries a white square instead, in the
 * same shape in green, which is how the two ends are told apart on the reference's map.
 */
const teardrop = (fill: string, inner: string) => `<svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 4px rgba(10,21,48,.35))">
  <path d="M16 31C16 31 3.5 19.4 3.5 12.5A12.5 12.5 0 0 1 28.5 12.5C28.5 19.4 16 31 16 31Z" fill="${fill}" stroke="#fff" stroke-width="1.5"/>
  ${inner}
</svg>`;

/** The station pin: the reference's teardrop, #1cb4d9, with the station number in white. */
const pinIcon = (n: number) => L.divIcon({
  className: '',
  html: teardrop('#1cb4d9', `<text x="16" y="17.5" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-family="system-ui" font-size="13" font-weight="500">${n}</text>`),
  iconSize: [32, 32],
  iconAnchor: [16, 31],
});

/** The trip's first point: the reference's green teardrop with a white square where the number goes. */
const startIcon = () => L.divIcon({
  className: '',
  html: teardrop('#00AD5C', `<rect x="11" y="7.5" width="10" height="10" rx="1" fill="#fff"/>`),
  iconSize: [32, 32],
  iconAnchor: [16, 31],
});

/**
 * A direction arrow on the route, the reference's own 12x12 red triangle, turned to the bearing it
 * sits on. It is the same triangle the platform's sprite draws; drawn here as an SVG so the screen
 * keeps no external image.
 */
const arrowIcon = (deg: number) => L.divIcon({
  className: '',
  html: `<svg width="12" height="12" viewBox="0 0 12 12" style="display:block;transform:rotate(${deg.toFixed(1)}deg)"><path d="M6 0L12 12H0Z" fill="#FF0000"/></svg>`,
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

/** The trip's last point: the reference's red triangle, turned the way the vehicle was heading. */
const endIcon = (deg: number) => L.divIcon({
  className: '',
  html: `<svg width="18" height="18" viewBox="0 0 12 12" style="display:block;transform:rotate(${deg.toFixed(1)}deg);filter:drop-shadow(0 1px 2px rgba(10,21,48,.45))"><path d="M6 0L12 12H0Z" fill="#FF0000" stroke="#fff" stroke-width="0.8"/></svg>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

/** The bearing between two points, in screen space, so the arrow follows the line as it is drawn. */
function bearing(from: L.Point, to: L.Point): number {
  return (Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI;
}

/** The direction the vehicle was heading, from the reading before it to the reading itself. */
function headingBetween(from: HistoryPoint, to: HistoryPoint): number {
  const rad = Math.PI / 180;
  const dx = (to.lon - from.lon) * Math.cos(((from.lat + to.lat) / 2) * rad);
  const dy = to.lat - from.lat;
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

/**
 * The vehicle while the player walks the day: the reference's own arrow, a pointed marker turned the
 * way it was driving, blue while it moves and red while it stands still. The reference turns its
 * glyph by the same bearing and paints it the same two colours, so the two screens read alike.
 */
const vehicleIcon = (deg: number, moving: boolean) => L.divIcon({
  className: '',
  html: `<svg width="26" height="26" viewBox="0 0 24 24" style="display:block;transform:rotate(${deg.toFixed(1)}deg);filter:drop-shadow(0 1px 3px rgba(10,21,48,.55))"><path d="M12 1.4 20.9 21.3 12 16.6 3.1 21.3Z" fill="${moving ? '#0AA5CA' : '#FF0000'}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

/**
 * The day on the map: the route, the direction it was driven, and a numbered pin per station.
 *
 * The route is the platform's own blue (#0000FF, 3px) and the arrows are its own red triangle, because
 * that is what the reference draws and the client reads the two screens against each other. The arrows
 * are placed along the line as it is projected on screen - one every ~110px - and redrawn on every zoom,
 * so the line says which way the vehicle went at any scale, and never turns into a solid red band when
 * the whole day is on screen. Below zoom 12 they are not drawn at all, as the reference hides them there.
 *
 * The rail on the map's end side is the reference's own set: full screen, route, arrows, stops, events,
 * then the two zoom steps. Each switch hides what it names and nothing else.
 */
export default function HistoryMap({ day, selected, onSelect, cursor, playing }: Props) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const drawn = useRef<L.FeatureGroup | undefined>(undefined);
  const arrows = useRef<L.LayerGroup | undefined>(undefined);
  const pins = useRef(new Map<number, L.Marker>());
  const cursorDot = useRef<L.Marker | undefined>(undefined);
  /** The way the vehicle was last seen heading, kept so a standing reading does not spin the arrow. */
  const heading = useRef(0);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  const [showRoute, setShowRoute] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [showStops, setShowStops] = useState(true);
  /** The reference's ruler: a switch, a clear, and a live distance between two points on the map. */
  const [rulerOn, setRulerOn] = useState(false);
  const [rulerMenu, setRulerMenu] = useState(false);
  const ruler = useRef<{ start?: L.LatLng; line?: L.Polyline; tip?: L.Tooltip }>({});

  /** The arrows for the current view: one every ~110 screen px along the projected route. */
  const drawArrows = useCallback(() => {
    const m = map.current;
    arrows.current?.remove();
    arrows.current = undefined;
    if (!m || !day || day.route.length < 2 || !showArrows || !showRoute) return;
    if (m.getZoom() < 12) return;
    const layer = L.layerGroup().addTo(m);
    arrows.current = layer;
    const SPACING = 110;
    const pts = day.route;
    let prev = m.latLngToContainerPoint([pts[0].lat, pts[0].lon]);
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const cur = m.latLngToContainerPoint([pts[i].lat, pts[i].lon]);
      let left = prev.distanceTo(cur);
      while (carry + left >= SPACING) {
        const t0 = (SPACING - carry) / left;
        const at = L.point(prev.x + (cur.x - prev.x) * t0, prev.y + (cur.y - prev.y) * t0);
        L.marker(m.containerPointToLatLng(at), { icon: arrowIcon(bearing(prev, cur)), interactive: false, keyboard: false })
          .addTo(layer);
        prev = at;
        left = prev.distanceTo(cur);
        carry = 0;
      }
      carry += left;
      prev = cur;
    }
  }, [day, showArrows, showRoute]);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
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
    if (!day || day.route.length === 0) { drawArrows(); return; }

    if (showRoute) {
      L.polyline(day.route.map((p) => [p.lat, p.lon] as [number, number]), {
        color: '#0000FF', weight: 3, opacity: 1, interactive: false, className: 'history-route',
      }).addTo(group);
    }

    if (showStops) {
      for (const s of day.segments) {
        if (s.kind === 'start') continue; // the reference leaves the start of the trip unnumbered
        const marker = L.marker([s.start.lat, s.start.lon], { icon: pinIcon(s.index), keyboard: true })
          .addTo(group)
          .bindPopup(popupHtml(s, t), { closeButton: true, autoPan: true });
        marker.on('click', () => selectRef.current(s.index));
        pins.current.set(s.index, marker);
      }
    }

    // Where the day started and where it ended: the reference's green disc and red triangle.
    const first = day.route[0];
    const last = day.route[day.route.length - 1];
    L.marker([first.lat, first.lon], { icon: startIcon(), interactive: false, keyboard: false }).addTo(group);
    if (day.route.length > 1) {
      const before = m.latLngToContainerPoint([day.route[day.route.length - 2].lat, day.route[day.route.length - 2].lon]);
      const at = m.latLngToContainerPoint([last.lat, last.lon]);
      L.marker([last.lat, last.lon], { icon: endIcon(bearing(before, at)), interactive: false, keyboard: false }).addTo(group);
    }

    m.fitBounds(group.getBounds().pad(0.15));
    drawArrows();
  }, [day, t, showRoute, showStops, drawArrows]);

  // The arrows follow the view: every zoom and every pan re-places them.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const redraw = () => drawArrows();
    m.on('zoomend moveend', redraw);
    return () => { m.off('zoomend moveend', redraw); };
  }, [drawArrows]);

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

  // The vehicle the player stands on: one reading at a time, drawn as an arrow turned the way it drove.
  useEffect(() => {
    const m = map.current;
    const route = day?.route;
    if (!m || !route || route.length === 0) { cursorDot.current?.remove(); cursorDot.current = undefined; return; }
    const i = Math.max(0, Math.min(cursor, route.length - 1));
    const p = route[i];
    const from = route[Math.max(0, i - 1)];
    const to = route[Math.min(route.length - 1, Math.max(1, i))];
    if (from && to && (from.lat !== to.lat || from.lon !== to.lon)) heading.current = headingBetween(from, to);
    const icon = vehicleIcon(heading.current, p.speedKmh > 0.5);
    if (!cursorDot.current) {
      cursorDot.current = L.marker([p.lat, p.lon], { icon, zIndexOffset: 1000, interactive: false, keyboard: false }).addTo(m);
    } else {
      cursorDot.current.setLatLng([p.lat, p.lon]).setIcon(icon);
    }
  }, [cursor, day]);

  /** Where the player is standing: the reading the centre button and the follow both aim at. */
  const cursorPoint = useCallback((): { lat: number; lon: number } | undefined => {
    if (!day || day.route.length === 0) return undefined;
    return day.route[Math.min(cursor, day.route.length - 1)];
  }, [day, cursor]);

  /** The reading the follow loop aims at, kept out of the loop's own dependencies. */
  const standing = useRef<{ lat: number; lon: number } | undefined>(undefined);
  standing.current = cursorPoint();

  // While the player walks the day the map rides the vehicle: the arrow stays in frame and the map
  // creeps under it. The day opens on the whole route; the first press of play brings the view to
  // street level on the reading it stands on, then every frame closes a share of the gap, so the
  // vehicle never jumps to an edge and the map never snaps.
  useEffect(() => {
    const m = map.current;
    if (!m || !playing) return;
    const start = standing.current;
    if (start) m.setView([start.lat, start.lon], Math.max(m.getZoom(), 16), { animate: false });
    let frame = 0;
    const step = () => {
      const p = standing.current;
      if (p) {
        const here = m.getCenter();
        const target = L.latLng(p.lat, p.lon);
        if (m.distance(here, target) > 0.4) {
          m.panTo(L.latLng(here.lat + (target.lat - here.lat) * 0.3, here.lng + (target.lng - here.lng) * 0.3), { animate: false });
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  /** The reference's centre button: bring the map back to where the player is standing. */
  const centre = useCallback(() => {
    const m = map.current;
    const p = cursorPoint();
    if (!m || !p) return;
    m.setView([p.lat, p.lon], Math.max(m.getZoom(), 16), { animate: true });
  }, [cursorPoint]);

  /** Clear the ruler: the line, its label and the point it started from. */
  const clearRuler = useCallback(() => {
    const r = ruler.current;
    r.line?.remove();
    r.tip?.remove();
    ruler.current = {};
  }, []);

  // The ruler in action: a click starts the measurement, moving the pointer draws the line and the
  // distance beside it, and a second click fixes it. The label reads like the reference's: ٢.١٩ كيلومتر.
  useEffect(() => {
    const m = map.current;
    if (!m || !rulerOn) return;
    const label = (meters: number) => `${(meters / 1000).toFixed(2)} ${t.history.kmUnit}`;
    const onMove = (e: L.LeafletMouseEvent) => {
      const start = ruler.current.start;
      if (!start) return;
      const line: [number, number][] = [[start.lat, start.lng], [e.latlng.lat, e.latlng.lng]];
      if (!ruler.current.line) {
        ruler.current.line = L.polyline(line, { color: '#FF0000', weight: 2, dashArray: '5 4', interactive: false }).addTo(m);
      } else {
        ruler.current.line.setLatLngs(line);
      }
      const mid = L.latLng((start.lat + e.latlng.lat) / 2, (start.lng + e.latlng.lng) / 2);
      if (!ruler.current.tip) {
        ruler.current.tip = L.tooltip({ permanent: true, direction: 'center', className: 'history-ruler-tip' })
          .setLatLng(mid).setContent(label(start.distanceTo(e.latlng))).addTo(m);
      } else {
        ruler.current.tip.setLatLng(mid).setContent(label(start.distanceTo(e.latlng)));
      }
    };
    const onClick = (e: L.LeafletMouseEvent) => {
      if (!ruler.current.start) {
        ruler.current.start = e.latlng;
        return;
      }
      // The second click fixes the measurement; the next one starts a new one.
      ruler.current.start = undefined;
    };
    m.on('mousemove', onMove);
    m.on('click', onClick);
    const box = m.getContainer();
    box.style.cursor = 'crosshair';
    return () => {
      m.off('mousemove', onMove);
      m.off('click', onClick);
      box.style.cursor = '';
    };
  }, [rulerOn, t]);

  const hasDay = Boolean(day && day.route.length > 0);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" data-history-map />

      {/* The reference's ruler and centre pair, sitting beside the top of the rail. */}
      <div className="absolute end-[60px] top-3 z-[1001] hidden md:block" data-history-tools>
        <div className="flex flex-col overflow-hidden rounded-[10px] bg-shell shadow-[0_2px_8px_rgba(10,21,48,.18)] ring-1 ring-field-line">
          <RailButton flat label={t.history.map.ruler} active={rulerOn} onClick={() => setRulerMenu((v) => !v)}>
            <RulerIcon />
          </RailButton>
          <span className="mx-[6px] h-px flex-none bg-field-line" />
          <RailButton flat label={t.history.map.centre} active={false} disabled={!hasDay} onClick={centre}>
            <TargetIcon />
          </RailButton>
        </div>
        {rulerMenu && (
            <div className="absolute end-[44px] top-0 w-[300px] rounded-xl bg-shell p-3 shadow-[0_6px_24px_rgba(10,21,48,.22)] ring-1 ring-field-line" data-history-ruler-menu>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-ink">{t.history.map.ruler}</span>
                <button type="button" onClick={() => setRulerMenu(false)} aria-label={t.common.close}
                  className="grid size-6 place-items-center rounded-md text-ink-dim hover:text-ink">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
              <div className="flex overflow-hidden rounded-lg ring-1 ring-field-line">
                <button type="button" onClick={() => setRulerOn(true)}
                  className={`flex-1 py-2 text-sm ${rulerOn ? 'bg-[#0AA5CA] text-white' : 'bg-shell text-ink-dim'}`}>{t.history.map.rulerOn}</button>
                <button type="button" onClick={() => { setRulerOn(false); clearRuler(); }}
                  className={`flex-1 py-2 text-sm ${!rulerOn ? 'bg-[#0AA5CA] text-white' : 'bg-shell text-ink-dim'}`}>{t.history.map.rulerOff}</button>
              </div>
              <button type="button" onClick={clearRuler}
                className="mt-2 w-full rounded-lg py-2 text-sm text-ink ring-1 ring-field-line hover:bg-shell-2">{t.history.map.rulerClear}</button>
            </div>
        )}
      </div>

      {/* The reference's own rail: 36x36 squares, 8px apart, the active one in the brand's cyan. */}
      <div className="absolute end-3 top-3 z-[1000] hidden flex-col gap-2 md:flex" data-history-rail>
        <RailButton label={t.history.map.expand} active={false}
          onClick={() => { const box = el.current?.parentElement; if (!box) return; if (document.fullscreenElement) void document.exitFullscreen(); else void box.requestFullscreen?.(); }}>
          <ExpandIcon />
        </RailButton>
        <RailButton label={t.history.map.route} active={showRoute && hasDay} disabled={!hasDay} onClick={() => setShowRoute((v) => !v)}>
          <RouteIcon />
        </RailButton>
        <RailButton label={t.history.map.arrows} active={showArrows && hasDay} disabled={!hasDay} onClick={() => setShowArrows((v) => !v)}>
          <ArrowSwitchIcon />
        </RailButton>
        <RailButton label={t.history.map.stops} active={showStops && hasDay} disabled={!hasDay} onClick={() => setShowStops((v) => !v)}>
          <StopIcon />
        </RailButton>
        <RailButton label={t.history.map.noEvents} active={false} disabled onClick={() => undefined}>
          <BellIcon />
        </RailButton>
        <RailButton label={t.map.zoomIn} active={false} onClick={() => map.current?.zoomIn()}>
          <PlusIcon />
        </RailButton>
        <RailButton label={t.map.zoomOut} active={false} onClick={() => map.current?.zoomOut()}>
          <MinusIcon />
        </RailButton>
      </div>

      <MapAttribution html={MAP_LAYERS[DEFAULT_MAP_LAYER].attribution} placement="bottom-end" />
    </div>
  );
}

function RailButton({ label, active, disabled, onClick, children, flat }: {
  label: string; active: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; flat?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label} aria-label={label} aria-pressed={active}
      className={`grid size-9 place-items-center transition ${
        flat ? '' : 'rounded-[10px] shadow-[0_2px_8px_rgba(10,21,48,.18)] ring-1 ring-field-line'
      } ${active ? 'bg-[#0AA5CA] text-white' : 'bg-shell text-ink-dim'
      } ${disabled ? 'cursor-not-allowed opacity-40' : 'hover:text-ink'}`}>
      {children}
    </button>
  );
}

const S = 'size-4';
const ExpandIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
);
const RouteIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><circle cx="6" cy="18" r="2.4" /><circle cx="18" cy="6" r="2.4" /><path d="M8.4 17.2c4-1 2-5.4 5.2-6.6 1.2-.5 2-.9 2.4-2" /></svg>
);
const ArrowSwitchIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><path d="M12 3l6 12H6z" /><path d="M12 15v6" /></svg>
);
const StopIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><rect x="6" y="5" width="12" height="14" rx="2.5" /><path d="M9 9h6M9 13h4" /></svg>
);
const BellIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
);
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={S}><path d="M12 5v14M5 12h14" /></svg>
);
const MinusIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={S}><path d="M5 12h14" /></svg>
);
const RulerIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><path d="M3 15.5L15.5 3l5.5 5.5L8.5 21z" /><path d="M7 12l2 2M10 9l2 2M13 6l2 2" /></svg>
);
const TargetIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={S}><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
);

/**
 * What the pin's popup says: the reference's own ten rows, in its own order - the address, the two
 * coordinates, the time, the driver, the distance, the two durations, the top speed and the engine
 * hours - at the reference's ~322px width. The rows we have no data for are a dash, never a zero.
 */
function popupHtml(s: HistorySegment, t: ReturnType<typeof useT>): string {
  const d = t.history.cardDuration;
  const moving = d(Math.floor(s.movingSec / 3600), Math.floor((s.movingSec % 3600) / 60), s.movingSec % 60);
  const stopped = d(Math.floor(s.stoppedSec / 3600), Math.floor((s.stoppedSec % 3600) / 60), s.stoppedSec % 60);
  // One line, never two: the date once, then the two clock times to the minute. A record that spans
  // midnight keeps both dates, because dropping one there would be wrong rather than short.
  const sameDay = date(s.startedAt) === date(s.endedAt);
  const hhmm = (ms: number) => clock(ms).slice(0, 5);
  const when = s.startedAt === s.endedAt
    ? `${date(s.startedAt)} ${hhmm(s.startedAt)}`
    : sameDay
      ? `${date(s.startedAt)} ${hhmm(s.startedAt)} – ${hhmm(s.endedAt)}`
      : `${date(s.startedAt)} ${hhmm(s.startedAt)} – ${date(s.endedAt)} ${hhmm(s.endedAt)}`;
  // The card wears the vehicle popup's own classes, so the two popups are one style by construction:
  // the same 12px rows in two columns, the same 44px head, the same body rule and the same frame.
  // Only the content differs - a record's rows here, a vehicle's there.
  const row = (label: string, value: string, ltr = false) =>
    `<div class="map-popup__row"><dt>${label}</dt><dd${ltr ? ' dir="ltr" style="unicode-bidi:isolate"' : ''}>${value}</dd></div>`;
  return `<div class="map-popup map-popup--record" data-history-segment="${s.index}">
    <div class="map-popup__head"><div class="map-popup__name">${s.index} · ${t.history.kinds[s.kind]}</div></div>
    <div class="map-popup__body"><div class="map-popup__rows">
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
    </div></div>
  </div>`;
}
