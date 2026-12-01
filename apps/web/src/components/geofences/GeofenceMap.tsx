'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { Geofence } from '@/lib/types';

interface Props {
  fences: Geofence[];
  draft: { lat: number; lon: number; radiusM: number } | null;
  onPick: (lat: number, lon: number) => void;
}

/** Shows saved circles in gold and the circle being drawn in blue. Click to set a new centre. */
export default function GeofenceMap({ fences, draft, onPick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const layer = useRef<L.LayerGroup | undefined>(undefined);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { center: [31.2, 29.92], zoom: 11, zoomControl: false });
    L.control.zoom({ position: 'bottomleft' }).addTo(map.current);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.on('click', (e) => pickRef.current(e.latlng.lat, e.latlng.lng));
    return () => { map.current?.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    for (const f of fences) {
      L.circle([f.centerLat, f.centerLon], { radius: f.radiusM, color: '#f2b632', weight: 2, fillOpacity: 0.15 }).bindTooltip(f.name).addTo(g);
    }
    if (draft) L.circle([draft.lat, draft.lon], { radius: draft.radiusM, color: '#2f7cff', weight: 3, fillOpacity: 0.25, dashArray: '6' }).addTo(g);
  }, [fences, draft]);

  return <div ref={el} className="h-full w-full cursor-crosshair" />;
}
