'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import type { Geofence, GeofencePoint, GeofenceShape } from '@/lib/types';
import { LayerToggle } from '../map/LayerToggle';
import { addMapLayer, DEFAULT_MAP_LAYER, SAUDI_BOUNDS, MapLayer } from '../map/layers';

export interface FenceDraft {
  shape: GeofenceShape;
  polygon: GeofencePoint[];
  center: GeofencePoint | null;
  radiusM: number | null;
  color: string;
}

interface Props {
  fences: Geofence[];
  draft: FenceDraft | null;
  selectedId: string | null;
  onPick: (p: GeofencePoint) => void;
  onFinish: () => void;
  onSelect: (id: string) => void;
}

/**
 * The zones screen's map: the saved zones in their own colours, and the one being drawn on top.
 * A click adds a corner to a polygon or sets a circle's centre, then its radius.
 */
export default function GeofenceMap({ fences, draft, selectedId, onPick, onFinish, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const saved = useRef<L.LayerGroup | undefined>(undefined);
  const drawing = useRef<L.LayerGroup | undefined>(undefined);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const [base, setBase] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const fitted = useRef(false);
  const pick = useRef(onPick);
  const finish = useRef(onFinish);
  const select = useRef(onSelect);
  pick.current = onPick;
  finish.current = onFinish;
  select.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false });
    m.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(m);
    saved.current = L.layerGroup().addTo(m);
    drawing.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng }));
    m.on('dblclick', () => finish.current());
    map.current = m;
    return () => { m.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = addMapLayer(m, base);
    tiles.current.bringToBack();
  }, [base]);

  // A double-click finishes a polygon, so it must not zoom the map while a zone is being drawn.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (draft) m.doubleClickZoom.disable(); else m.doubleClickZoom.enable();
  }, [draft]);

  useEffect(() => {
    const g = saved.current;
    if (!g) return;
    g.clearLayers();
    for (const f of fences) {
      const picked = f.id === selectedId;
      const style = { color: f.color, weight: picked ? 4 : 2, fillColor: f.color, fillOpacity: picked ? 0.32 : 0.2 };
      const layer = f.shape === 'circle' && f.centerLat != null && f.centerLon != null
        ? L.circle([f.centerLat, f.centerLon], { ...style, radius: f.radiusM ?? 0 })
        : L.polygon((f.polygon ?? []).map((p) => [p.lat, p.lon] as [number, number]), style);
      layer.bindTooltip(f.name).on('click', () => select.current(f.id));
      layer.addTo(g);
    }
    if (!fitted.current && fences.length > 0 && map.current) {
      fitted.current = true;
      map.current.fitBounds(L.featureGroup(g.getLayers()).getBounds(), { padding: [60, 60], maxZoom: 15 });
    }
  }, [fences, selectedId]);

  useEffect(() => {
    const g = drawing.current;
    if (!g) return;
    g.clearLayers();
    if (!draft) return;
    const style = { color: draft.color, weight: 3, fillColor: draft.color, fillOpacity: 0.25, dashArray: '6' };
    if (draft.shape === 'circle' && draft.center) {
      L.circle([draft.center.lat, draft.center.lon], { ...style, radius: draft.radiusM ?? 0 }).addTo(g);
      L.circleMarker([draft.center.lat, draft.center.lon], { radius: 4, color: draft.color, fillOpacity: 1 }).addTo(g);
      return;
    }
    const latlngs = draft.polygon.map((p) => [p.lat, p.lon] as [number, number]);
    if (latlngs.length >= 3) L.polygon(latlngs, style).addTo(g);
    else if (latlngs.length >= 2) L.polyline(latlngs, style).addTo(g);
    for (const p of draft.polygon) L.circleMarker([p.lat, p.lon], { radius: 4, color: draft.color, fillOpacity: 1 }).addTo(g);
  }, [draft]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className={`h-full w-full ${draft ? 'cursor-crosshair' : ''}`} />
      <div className="absolute end-3 top-3 z-[1000]">
        <LayerToggle layer={base} onChange={setBase} />
      </div>
    </div>
  );
}
