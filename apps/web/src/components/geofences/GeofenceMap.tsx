'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { Geofence } from '@/lib/types';
import { LayerToggle } from '../map/LayerToggle';
import { addMapLayer, DEFAULT_MAP_LAYER, SAUDI_BOUNDS, MapLayer } from '../map/layers';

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
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const [base, setBase] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const fitted = useRef(false);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false });
    map.current.fitBounds(SAUDI_BOUNDS);
    L.control.zoom({ position: 'bottomleft' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.on('click', (e) => pickRef.current(e.latlng.lat, e.latlng.lng));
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
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    for (const f of fences) {
      L.circle([f.centerLat, f.centerLon], { radius: f.radiusM, color: '#f2b632', weight: 2, fillOpacity: 0.15 }).bindTooltip(f.name).addTo(g);
    }
    // Centre on the existing zones once, instead of a fixed place.
    if (!fitted.current && fences.length > 0 && map.current) {
      fitted.current = true;
      map.current.fitBounds(L.featureGroup(g.getLayers()).getBounds(), { padding: [60, 60], maxZoom: 15 });
    }
    if (draft) L.circle([draft.lat, draft.lon], { radius: draft.radiusM, color: '#2f7cff', weight: 3, fillOpacity: 0.25, dashArray: '6' }).addTo(g);
  }, [fences, draft]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full cursor-crosshair" />
      <div className="absolute end-3 top-3 z-[1000]">
        <LayerToggle layer={base} onChange={setBase} />
      </div>
    </div>
  );
}
