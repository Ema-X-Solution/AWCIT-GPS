'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { Vehicle } from '@/lib/types';
import { vehicleIcon } from './vehicle-icon';

const DEFAULT_CENTER: L.LatLngTuple = [31.2001, 29.9187]; // Alexandria
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

interface Props { vehicles: Vehicle[]; selectedId: string | null; onSelect: (id: string) => void }

/** OpenStreetMap view with one marker per vehicle that has a position. */
export default function MapView({ vehicles, selectedId, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const markers = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { center: DEFAULT_CENTER, zoom: 11, zoomControl: false });
    L.control.zoom({ position: 'bottomleft' }).addTo(map.current);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map.current);
    return () => { map.current?.remove(); map.current = undefined; markers.current.clear(); };
  }, []);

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
