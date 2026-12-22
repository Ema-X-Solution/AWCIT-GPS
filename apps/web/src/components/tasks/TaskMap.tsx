'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Vehicle } from '@/lib/types';
import { addMapLayer, DEFAULT_MAP_LAYER, SAUDI_BOUNDS } from '@/components/map/layers';
import { vehicleIcon } from '@/components/map/vehicle-icon';

interface Props {
  vehicles: Vehicle[];
  /** The task whose pickup point is drawn on top of the fleet. */
  point: { lat: number; lon: number } | null;
}

/** The tasks screen's map: the same basemap and the same car markers as the live map, and the
 * pickup point of the task that is open. */
export default function TaskMap({ vehicles, point }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const fleet = useRef<L.LayerGroup | undefined>(undefined);
  const pin = useRef<L.LayerGroup | undefined>(undefined);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    m.fitBounds(SAUDI_BOUNDS);
    addMapLayer(m, DEFAULT_MAP_LAYER);
    L.control.zoom({ position: 'bottomleft' }).addTo(m);
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    fleet.current = L.layerGroup().addTo(m);
    pin.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => { ro.disconnect(); m.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    const group = fleet.current;
    if (!group) return;
    group.clearLayers();
    for (const v of vehicles) {
      if (v.lat === null || v.lon === null) continue;
      L.marker([v.lat, v.lon], { icon: vehicleIcon(v.status, v.heading ?? 0, false) }).addTo(group);
    }
  }, [vehicles]);

  useEffect(() => {
    const group = pin.current;
    const m = map.current;
    if (!group || !m) return;
    group.clearLayers();
    if (!point) return;
    L.marker([point.lat, point.lon], {
      icon: L.divIcon({ className: '', html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#0aa5ca;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(group);
    m.setView([point.lat, point.lon], Math.max(m.getZoom(), 12));
  }, [point]);

  return <div ref={el} className="h-full w-full" data-testid="tasks-map" />;
}
