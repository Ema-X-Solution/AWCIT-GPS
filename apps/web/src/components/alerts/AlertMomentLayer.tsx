'use client';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useMapSurface } from '../map/MapSurface';

export interface AlertMoment {
  id: string;
  lat: number;
  lon: number;
  /** The popup's own body, already translated by the screen. */
  html: string;
}

/**
 * The alert's moment, drawn on the shell's own map.
 *
 * The alerts screen used to carry a map of its own, which is why opening it threw the operator onto
 * a different map. It now draws on the map that is already there: one pin at the moment the operator
 * opened, with the platform's popup over it - address, the preview link, the coordinates, the
 * altitude, the speed and the time. The pin is removed when the screen closes or another moment is
 * opened, so the fleet's map is left as it was found.
 */
export function AlertMomentLayer({ moment }: { moment: AlertMoment | null }) {
  const { map } = useMapSurface();
  const group = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    group.current = layer;
    return () => { layer.remove(); group.current = null; };
  }, [map]);

  // One marker per opened moment. It is redrawn rather than accumulated, so opening a second event
  // moves the pin instead of leaving a trail of them.
  useEffect(() => {
    const layer = group.current;
    if (!map || !layer) return;
    layer.clearLayers();
    if (!moment) return;
    const marker = L.circleMarker([moment.lat, moment.lon], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#e11d48', fillOpacity: 1 })
      .addTo(layer)
      .bindPopup(moment.html, { maxWidth: 280, closeButton: true, autoPan: true });
    map.setView([moment.lat, moment.lon], Math.max(map.getZoom(), 15));
    marker.openPopup();
  }, [moment, map]);

  return null;
}
