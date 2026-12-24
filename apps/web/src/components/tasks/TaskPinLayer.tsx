'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useMapSurface } from '../map/MapSurface';

interface Props {
  /** The task whose pickup point is drawn on top of the fleet. */
  point: { lat: number; lon: number } | null;
}

/**
 * The tasks screen's pickup point, drawn on the shell's map.
 *
 * The fleet under it is the shell's own - the same cars, in the same places, as on the vehicles
 * screen - so this only adds the one pin the open task asks for, and takes it away again when the
 * form closes.
 */
export function TaskPinLayer({ point }: Props) {
  const { map } = useMapSurface();
  const group = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    group.current = layer;
    return () => { layer.remove(); group.current = null; };
  }, [map]);

  useEffect(() => {
    const layer = group.current;
    if (!map || !layer) return;
    layer.clearLayers();
    if (!point) return;
    L.marker([point.lat, point.lon], {
      icon: L.divIcon({ className: '', html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#0aa5ca;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(layer);
    map.setView([point.lat, point.lon], Math.max(map.getZoom(), 12));
  }, [point, map]);

  return null;
}
