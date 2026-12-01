'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { TrackPoint } from '@/lib/types';
import { vehicleIcon } from '../map/vehicle-icon';

interface Props { points: TrackPoint[]; index: number }

/** Draws the trip line and a marker at the current replay position. */
export default function TripMap({ points, index }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const layer = useRef<L.LayerGroup | undefined>(undefined);
  const marker = useRef<L.Marker | undefined>(undefined);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { center: [31.2, 29.92], zoom: 11, zoomControl: false });
    L.control.zoom({ position: 'bottomleft' }).addTo(map.current);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map.current);
    return () => { map.current?.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    layer.current?.remove(); marker.current?.remove();
    if (points.length === 0) return;
    const latlngs = points.map((p) => [p.lat, p.lon] as L.LatLngTuple);
    const line = L.polyline(latlngs, { color: '#2f7cff', weight: 5, opacity: 0.9 });
    const startDot = L.circleMarker(latlngs[0], { radius: 7, color: '#fff', fillColor: '#2fd28a', fillOpacity: 1 });
    const endDot = L.circleMarker(latlngs[latlngs.length - 1], { radius: 7, color: '#fff', fillColor: '#ff5d5d', fillOpacity: 1 });
    layer.current = L.layerGroup([line, startDot, endDot]).addTo(m);
    m.fitBounds(line.getBounds(), { padding: [50, 50] });
    marker.current = L.marker(latlngs[0], { icon: vehicleIcon('moving', points[0].heading, true) }).addTo(m);
  }, [points]);

  useEffect(() => {
    const p = points[index];
    if (p && marker.current) { marker.current.setLatLng([p.lat, p.lon]); marker.current.setIcon(vehicleIcon('moving', p.heading, true)); }
  }, [index, points]);

  return <div ref={el} className="h-full w-full" />;
}
