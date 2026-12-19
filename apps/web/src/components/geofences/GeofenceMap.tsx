'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import type { Geofence, GeofencePoint, GeofenceShape } from '@/lib/types';
import { LayerToggle } from '../map/LayerToggle';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS, MapLayer } from '../map/layers';
import { MapAttribution } from '../map/MapAttribution';

export interface FenceDraft {
  shape: GeofenceShape;
  polygon: GeofencePoint[];
  center: GeofencePoint | null;
  radiusM: number | null;
  color: string;
}

const DRAW_BLUE = '#3388ff';

/** The platform's corner handle: a small white square, the same one Leaflet's own drawing uses. */
const corner = L.divIcon({
  className: '',
  html: '<span style="display:block;width:11px;height:11px;background:#fff;border:1px solid #6b7485;box-sizing:border-box"></span>',
  iconSize: [11, 11],
  iconAnchor: [5, 5],
});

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
  const previewRef = useRef<L.LayerGroup | undefined>(undefined);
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
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    // The credit lives in our own button. A tile or vector layer still registers Leaflet's control on
    // the map after the map is built, and left alone it paints an empty dark rectangle behind the
    // layer switch. It is swept off here and again on every layer add.
    const dropCredit = () => m.getContainer().querySelectorAll('.leaflet-control-attribution').forEach((n) => n.remove());
    dropCredit();
    m.on('layeradd', dropCredit);

    m.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(m);
    // The panel and the form change the frame around the map without resizing the window.
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    (m as unknown as { __ro?: ResizeObserver }).__ro = ro;
    saved.current = L.layerGroup().addTo(m);
    drawing.current = L.layerGroup().addTo(m);
    previewRef.current = L.layerGroup().addTo(m);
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

  // A circle is drawn by dragging out from its centre, so the map must not pan while one is drawn.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!draft || draft.shape !== 'circle') return;
    const start: { at: L.LatLng | null } = { at: null };
    const down = (e: L.LeafletMouseEvent) => { start.at = e.latlng; m.dragging.disable(); };
    const move = (e: L.LeafletMouseEvent) => {
      const from = start.at;
      const preview = previewRef.current;
      if (!from || !preview) return;
      preview.clearLayers();
      L.circle(from, { radius: m.distance(from, e.latlng), color: DRAW_BLUE, weight: 4, fillColor: DRAW_BLUE, fillOpacity: 0.2 }).addTo(preview);
    };
    const up = (e: L.LeafletMouseEvent) => {
      m.dragging.enable();
      previewRef.current?.clearLayers();
      const from = start.at;
      start.at = null;
      if (!from || m.distance(from, e.latlng) < 10) return;
      // The centre first, then the edge, so the draft has the centre when the radius arrives.
      pick.current({ lat: from.lat, lon: from.lng });
      setTimeout(() => pick.current({ lat: e.latlng.lat, lon: e.latlng.lng }), 0);
    };
    m.on('mousedown', down);
    m.on('mousemove', move);
    m.on('mouseup', up);
    return () => {
      m.off('mousedown', down); m.off('mousemove', move); m.off('mouseup', up);
      m.dragging.enable();
      previewRef.current?.clearLayers();
    };
  }, [draft?.shape]);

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
    // The platform draws an unfinished shape in Leaflet's own blue and switches it to the chosen
    // colour the moment the shape holds: three corners for a polygon, a radius for a circle.
    const holds = draft.shape === 'circle' ? draft.radiusM != null : draft.polygon.length >= 3;
    const color = holds ? draft.color : DRAW_BLUE;
    const style = { color, weight: 4, fillColor: color, fillOpacity: 0.2 };
    if (draft.shape === 'circle' && draft.center) {
      L.circle([draft.center.lat, draft.center.lon], { ...style, radius: draft.radiusM ?? 0 }).addTo(g);
      if (draft.radiusM == null) L.marker([draft.center.lat, draft.center.lon], { icon: corner, interactive: false }).addTo(g);
      return;
    }
    const latlngs = draft.polygon.map((p) => [p.lat, p.lon] as [number, number]);
    if (latlngs.length >= 3) L.polygon(latlngs, style).addTo(g);
    else if (latlngs.length >= 2) L.polyline(latlngs, style).addTo(g);
    // The first corner ends the polygon, the way the platform ends it: one click on it.
    draft.polygon.forEach((p, i) => {
      const m = L.marker([p.lat, p.lon], { icon: corner });
      if (i === 0 && draft.polygon.length >= 3) {
        m.on('click', (e) => { L.DomEvent.stopPropagation(e); finish.current(); });
      }
      m.addTo(g);
    });
  }, [draft]);

  return (
    // The cursor lives on the wrapper: Leaflet owns the host div's class list, and a className React
    // rewrites would wipe `leaflet-container` and with it every tile's positioning.
    <div className={`relative h-full w-full ${draft ? 'cursor-crosshair' : ''}`}>
      <div ref={el} className="h-full w-full" />
      <div className="absolute end-3 top-3 z-[1000]">
        <LayerToggle layer={base} onChange={setBase} />
      </div>
      <MapAttribution html={MAP_LAYERS[base].attribution} placement="auto" />
    </div>
  );
}
