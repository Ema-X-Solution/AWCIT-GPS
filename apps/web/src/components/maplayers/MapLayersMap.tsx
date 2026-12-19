'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import type { Landmark, Road } from '@/lib/types';
import type { Point } from '@/lib/maplayers';
import { LayerToggle } from '../map/LayerToggle';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS, MapLayer } from '../map/layers';
import { MapAttribution } from '../map/MapAttribution';

const DRAFT_BLUE = '#3388ff';

/** The pin drawn inline, so a landmark never depends on Leaflet's default icon images. */
export function pinIcon(color = '#0AA5CA', draft = false): L.DivIcon {
  return L.divIcon({
    className: draft ? 'awcit-landmark awcit-landmark-draft' : 'awcit-landmark',
    html:
      `<svg width="26" height="34" viewBox="0 0 26 34" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<path d="M13 33C13 33 25 20.6 25 13C25 6.4 19.6 1 13 1C6.4 1 1 6.4 1 13C1 20.6 13 33 13 33Z" fill="${color}" stroke="#ffffff" stroke-width="2"/>` +
      `<circle cx="13" cy="13" r="4.5" fill="#ffffff"/></svg>`,
    iconSize: [26, 34],
    iconAnchor: [13, 33],
  });
}

interface Props {
  landmarks: Landmark[];
  roads: Road[];
  /** The point being placed, while the landmark form is open. */
  draftPin: Point | null;
  /** The line being drawn, while the road form is open. */
  draftLine: Point[];
  draftColor: string;
  selectedId: string | null;
  onPick: (p: Point) => void;
  onSelect: (id: string) => void;
}

/**
 * The landmarks and roads screen's map: every saved pin and line, plus the one being drawn.
 * A click hands the point back, so the form decides whether it lands a pin or a corner of a line.
 */
export default function MapLayersMap({ landmarks, roads, draftPin, draftLine, draftColor, selectedId, onPick, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const saved = useRef<L.LayerGroup | undefined>(undefined);
  const draft = useRef<L.LayerGroup | undefined>(undefined);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const [base, setBase] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const fitted = useRef(false);
  const pick = useRef(onPick);
  const select = useRef(onSelect);
  pick.current = onPick;
  select.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    // The credit lives in our own button. A tile or vector layer still registers Leaflet's control on
    // the map after the map is built, and left alone it paints an empty dark rectangle behind the
    // layer switch. It is swept off here and again on every layer add.
    const dropCredit = () => m.getContainer().querySelectorAll('.leaflet-control-attribution').forEach((n) => n.remove());
    dropCredit();
    m.on('layeradd', dropCredit);

    m.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(m);
    // The panel changes the frame around the map without resizing the window.
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    (m as unknown as { __ro?: ResizeObserver }).__ro = ro;
    saved.current = L.layerGroup().addTo(m);
    draft.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng }));
    map.current = m;
    return () => {
      (m as unknown as { __ro?: ResizeObserver }).__ro?.disconnect();
      m.remove();
      map.current = undefined;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = addMapLayer(m, base);
    tiles.current.bringToBack();
  }, [base]);

  // Every saved landmark and road, with the selected one drawn heavier.
  useEffect(() => {
    const g = saved.current;
    if (!g) return;
    g.clearLayers();
    for (const p of landmarks) {
      L.marker([p.lat, p.lon], { icon: pinIcon(p.id === selectedId ? '#0E7C9B' : '#0AA5CA') })
        .bindTooltip(p.name, { direction: 'top', offset: [0, -30] })
        .on('click', () => select.current(p.id))
        .addTo(g);
    }
    for (const r of roads) {
      if ((r.points?.length ?? 0) < 2) continue;
      L.polyline(r.points.map((p) => [p.lat, p.lon] as [number, number]), {
        color: r.color, weight: r.id === selectedId ? 7 : 5, opacity: 0.9,
      })
        .bindTooltip(r.name)
        .on('click', () => select.current(r.id))
        .addTo(g);
    }
    if (!fitted.current && g.getLayers().length > 0 && map.current) {
      fitted.current = true;
      map.current.fitBounds(L.featureGroup(g.getLayers()).getBounds(), { padding: [60, 60], maxZoom: 14 });
    }
  }, [landmarks, roads, selectedId]);

  // What the open form is drawing: a lone pin, or the line as far as it has been clicked.
  useEffect(() => {
    const g = draft.current;
    if (!g) return;
    g.clearLayers();
    if (draftPin) L.marker([draftPin.lat, draftPin.lon], { icon: pinIcon(draftColor, true), interactive: false }).addTo(g);
    if (draftLine.length === 1) {
      L.circleMarker([draftLine[0].lat, draftLine[0].lon], { radius: 5, color: DRAFT_BLUE, fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(g);
    } else if (draftLine.length > 1) {
      L.polyline(draftLine.map((p) => [p.lat, p.lon] as [number, number]), { color: draftColor, weight: 5, opacity: 0.9 }).addTo(g);
      for (const p of draftLine) {
        L.circleMarker([p.lat, p.lon], { radius: 4, color: DRAFT_BLUE, fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(g);
      }
    }
  }, [draftPin, draftLine, draftColor]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      {/* Above Leaflet's own zoom control, which sits in the same corner: at bottom-6 the white
          switch drew on top of its two dark cells and read as a dark box behind the switch. */}
      <div className="absolute bottom-24 end-4 z-[1000]">
        <LayerToggle layer={base} onChange={setBase} />
      </div>
      <MapAttribution html={MAP_LAYERS[base].attribution} placement="auto" />
    </div>
  );
}
