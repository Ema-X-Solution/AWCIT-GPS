'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, MapLayer } from '../map/layers';
import { LayerToggle } from '../map/LayerToggle';
import { MapAttribution } from '../map/MapAttribution';
import { SAUDI_BOUNDS } from '../map/layers';

export interface AlertMoment {
  id: string;
  lat: number;
  lon: number;
  /** The popup's own body, already translated by the screen. */
  html: string;
}

/**
 * The map the alerts screen draws its events on: the fleet's usual base layers, and one marker at the
 * moment the operator opened, with the platform's popup over it - address, the preview link, the
 * coordinates, the altitude, the speed and the time.
 *
 * It is deliberately thin. It knows nothing about rules or filters; it is handed the one moment to
 * show and puts it on the map, so the panel and the table both reach it through the same prop.
 */
export default function AlertMap({ moment }: { moment: AlertMoment | null }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const layer = useRef<L.LayerGroup | undefined>(undefined);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const [base, setBase] = useState<MapLayer>(DEFAULT_MAP_LAYER);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    const dropCredit = () => m.getContainer().querySelectorAll('.leaflet-control-attribution').forEach((n) => n.remove());
    dropCredit();
    m.on('layeradd', dropCredit);
    m.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(m);
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      ro.disconnect();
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

  // One marker per opened moment. It is redrawn rather than accumulated, so opening a second event
  // moves the pin instead of leaving a trail of them.
  useEffect(() => {
    const m = map.current;
    const group = layer.current;
    if (!m || !group) return;
    group.clearLayers();
    if (!moment) return;
    const marker = L.circleMarker([moment.lat, moment.lon], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#e11d48', fillOpacity: 1 })
      .addTo(group)
      .bindPopup(moment.html, { maxWidth: 280, closeButton: true, autoPan: true });
    m.setView([moment.lat, moment.lon], Math.max(m.getZoom(), 15));
    marker.openPopup();
  }, [moment]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      <div className="absolute end-3 top-3 z-[1000]">
        <LayerToggle layer={base} onChange={setBase} />
      </div>
      <MapAttribution html={MAP_LAYERS[base].attribution} placement="auto" />
    </div>
  );
}
