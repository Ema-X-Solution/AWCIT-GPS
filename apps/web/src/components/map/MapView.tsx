'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { Geofence, Vehicle } from '@/lib/types';
import type { TrailPoint } from '@/lib/use-trail';
import { vehicleIcon } from './vehicle-icon';

const DEFAULT_CENTER: L.LatLngTuple = [31.2001, 29.9187]; // Alexandria
export type MapLayer = 'street' | 'satellite';
const LAYERS: Record<MapLayer, { url: string; attribution: string }> = {
  street: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap' },
  satellite: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: 'Imagery © Esri' },
};

const NO_FENCES: Geofence[] = [];
const NO_TRAIL: TrailPoint[] = [];

interface Props {
  vehicles: Vehicle[]; selectedId: string | null; onSelect: (id: string) => void;
  layer?: MapLayer; fitSignal?: number; fences?: Geofence[]; trail?: TrailPoint[];
}

/** OpenStreetMap view with one marker per vehicle that has a position. */
export default function MapView({ vehicles, selectedId, onSelect, layer = 'street', fitSignal = 0, fences = NO_FENCES, trail = NO_TRAIL }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const markers = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const tiles = useRef<L.TileLayer | undefined>(undefined);
  const fenceLayer = useRef<L.LayerGroup | undefined>(undefined);
  const trailLine = useRef<L.Polyline | undefined>(undefined);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { center: DEFAULT_CENTER, zoom: 11, zoomControl: false });
    L.control.zoom({ position: 'topleft' }).addTo(map.current);
    fenceLayer.current = L.layerGroup().addTo(map.current);
    // The side rail and panels resize the container; keep tiles filling it.
    const observer = new ResizeObserver(() => map.current?.invalidateSize());
    observer.observe(el.current);
    return () => { observer.disconnect(); trailLine.current = undefined; map.current?.remove(); map.current = undefined; markers.current.clear(); };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = L.tileLayer(LAYERS[layer].url, { maxZoom: 19, attribution: LAYERS[layer].attribution }).addTo(m);
    tiles.current.bringToBack();
  }, [layer]);

  useEffect(() => {
    const g = fenceLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const f of fences) {
      L.circle([f.centerLat, f.centerLon], { radius: f.radiusM, color: '#f2b632', weight: 2, fillOpacity: 0.12, interactive: false }).bindTooltip(f.name).addTo(g);
    }
  }, [fences]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!trailLine.current) trailLine.current = L.polyline([], { color: '#2f7cff', weight: 4, opacity: 0.85, interactive: false }).addTo(m);
    trailLine.current.setLatLngs(trail);
  }, [trail]);

  useEffect(() => {
    const m = map.current;
    if (!m || fitSignal === 0) return;
    const pts = [...markers.current.values()].map((x) => x.getLatLng());
    if (pts.length > 0) m.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 15 });
  }, [fitSignal]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const live = new Set<string>();
    for (const v of vehicles) {
      if (v.lat === null || v.lon === null) continue;
      live.add(v.id);
      const icon = vehicleIcon(v.status, v.heading ?? 0, v.id === selectedId);
      const existing = markers.current.get(v.id);
      if (existing) { existing.setLatLng([v.lat, v.lon]); existing.setIcon(icon); }
      else markers.current.set(v.id, L.marker([v.lat, v.lon], { icon }).on('click', () => onSelectRef.current(v.id)).addTo(m));
    }
    for (const [id, marker] of markers.current) if (!live.has(id)) { marker.remove(); markers.current.delete(id); }

    if (!fitted.current && live.size > 0) {
      fitted.current = true;
      m.fitBounds(L.latLngBounds([...markers.current.values()].map((x) => x.getLatLng())), { padding: [60, 60], maxZoom: 15 });
    }
  }, [vehicles, selectedId]);

  useEffect(() => {
    const v = vehicles.find((x) => x.id === selectedId);
    if (v && v.lat !== null && v.lon !== null) map.current?.panTo([v.lat, v.lon]);
    // Only re-centre when the selection changes, not on every live update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return <div ref={el} className="h-full w-full" />;
}
