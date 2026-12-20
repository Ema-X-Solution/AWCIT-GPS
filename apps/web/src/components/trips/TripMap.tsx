'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { TrackPoint } from '@/lib/types';
import { LayerToggle } from '../map/LayerToggle';
import { addMapLayer, DEFAULT_MAP_LAYER, MAP_LAYERS, SAUDI_BOUNDS, MapLayer } from '../map/layers';
import { MapAttribution } from '../map/MapAttribution';
import { vehicleIcon } from '../map/vehicle-icon';

interface Props { points: TrackPoint[]; index: number }

/** Draws the trip line and a marker at the current replay position. */
export default function TripMap({ points, index }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const layer = useRef<L.LayerGroup | undefined>(undefined);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const marker = useRef<L.Marker | undefined>(undefined);
  const [base, setBase] = useState<MapLayer>(DEFAULT_MAP_LAYER);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    // The credit lives in our own button. A tile or vector layer still registers Leaflet's control on
    // the map after the map is built, and left alone it paints an empty dark rectangle behind the
    // layer switch. It is swept off here and again on every layer add.
    const dropCredit = () => map.current!.getContainer().querySelectorAll('.leaflet-control-attribution').forEach((n) => n.remove());
    dropCredit();
    map.current!.on('layeradd', dropCredit);

    map.current.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(map.current);
    return () => { map.current?.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = addMapLayer(m, base);
    tiles.current.bringToBack();
  }, [base]);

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
