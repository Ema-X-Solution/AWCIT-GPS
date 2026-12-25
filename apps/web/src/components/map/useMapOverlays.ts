'use client';
import L from 'leaflet';
import { useEffect, type RefObject } from 'react';
import type { Landmark, Road } from '@/lib/types';
import type { MapTools } from './map-tools';
import { escapeHtml } from '@/lib/escape-html';

/** A pin drawn inline so a landmark never depends on Leaflet's default icon images. */
function landmarkIcon(): L.DivIcon {
  return L.divIcon({
    className: 'awcit-landmark',
    html: '<svg width="26" height="34" viewBox="0 0 26 34" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M13 33C13 33 25 20.6 25 13C25 6.4 19.6 1 13 1C6.4 1 1 6.4 1 13C1 20.6 13 33 13 33Z" fill="#0AA5CA" stroke="#ffffff" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#ffffff"/></svg>',
    iconSize: [26, 34],
    iconAnchor: [13, 33],
    tooltipAnchor: [0, 0],
  });
}

type Layers = Partial<Record<'routes' | 'poi' | 'traffic', L.LayerGroup>>;

export function useMapOverlays(map: RefObject<L.Map | undefined>, extra: RefObject<Layers>,
  tools: MapTools, poi: Landmark[], routes: Road[]) {
  // Routes, POI and traffic have their own groups so the switches are wired to real layers.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const key of ['routes', 'poi', 'traffic'] as const) {
      const g = (extra.current[key] ??= L.layerGroup());
      if (tools[key]) { if (!m.hasLayer(g)) m.addLayer(g); }
      else if (m.hasLayer(g)) m.removeLayer(g);
    }
  }, [tools.routes, tools.poi, tools.traffic]);

  // Landmarks: one pin per point the link carries.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const g = (extra.current.poi ??= L.layerGroup());
    g.clearLayers();
    for (const p of poi) {
      L.marker([p.lat, p.lon], { title: p.name, icon: landmarkIcon() })
        .bindTooltip(escapeHtml(p.name), { direction: 'top', offset: [0, -30] })
        .addTo(g);
    }
    if (poi.length && !m.hasLayer(g)) m.addLayer(g);
  }, [poi]);

  // Roads: the coloured line the link carries.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const g = (extra.current.routes ??= L.layerGroup());
    g.clearLayers();
    for (const r of routes) {
      if ((r.points?.length ?? 0) > 1) {
        L.polyline(r.points.map((p): [number, number] => [p.lat, p.lon]), { color: r.color, weight: 5, opacity: 0.9 })
          .bindTooltip(escapeHtml(r.name))
          .addTo(g);
      }
    }
    if (routes.length && !m.hasLayer(g)) m.addLayer(g);
  }, [routes]);
}
