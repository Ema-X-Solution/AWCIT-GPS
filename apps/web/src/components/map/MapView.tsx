'use client';
import L from 'leaflet';
import { MarkerClusterGroup, type MarkerCluster } from 'leaflet.markercluster';
import { useEffect, useRef } from 'react';
import { Geofence, Vehicle } from '@/lib/types';
import type { TrailPoint } from '@/lib/use-trail';
import { vehicleIcon } from './vehicle-icon';
import { useT } from '@/lib/i18n';
import { addMapLayer, DEFAULT_MAP_LAYER, SAUDI_BOUNDS, MapLayer } from './layers';


/**
 * The platform's cluster: a 58px disc with a 3px green ring, a 3px teal ring inside it, and the
 * count in white bold 12px on a teal core. Real clustering by distance, not a fixed zoom.
 */
const clusterIcon = (c: MarkerCluster) => L.divIcon({
  className: 'vehicle-cluster', iconSize: [58, 58], iconAnchor: [29, 29],
  html: `<div style="width:58px;height:58px;box-sizing:border-box;border-radius:50%;border:3px solid #00AD5C;background:#0AA5CA;display:grid;place-items:center;box-shadow:0 2px 8px rgba(0,0,0,0.35);color:#fff;font-weight:bold;font-size:12px">`
    + `<span style="display:block;width:100%;height:100%;box-sizing:border-box;border-radius:50%;border:3px solid #0AA5CA;display:grid;place-items:center">${c.getChildCount()}</span></div>`,
});

/** Zoom level from which every vehicle shows its name chip. */
const LABEL_ZOOM = 16;

const NO_FENCES: Geofence[] = [];
const NO_TRAIL: TrailPoint[] = [];

interface Props {
  vehicles: Vehicle[]; selectedId: string | null; onSelect: (id: string) => void;
  layer?: MapLayer; onReady?: (map: L.Map) => void; fitSignal?: number; fences?: Geofence[]; trail?: TrailPoint[];
  /** Keep this vehicle under the centre of the map as it moves. */
  followId?: string | null;
}

/** Map with one marker per vehicle that has a position. Satellite tiles by default. */
export default function MapView({ vehicles, selectedId, onSelect, layer = DEFAULT_MAP_LAYER, onReady, fitSignal = 0, fences = NO_FENCES, trail = NO_TRAIL, followId = null }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const markers = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const tiles = useRef<L.FeatureGroup | undefined>(undefined);
  const cluster = useRef<MarkerClusterGroup | undefined>(undefined);
  const fenceLayer = useRef<L.LayerGroup | undefined>(undefined);
  const trailLine = useRef<L.Polyline | undefined>(undefined);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  /** Fits the map to the vehicles, but only once the container has a real size. */
  const fitToMarkers = useRef<() => boolean>(() => false);

  const unit = useT().vehicle.kmh;
  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { maxZoom: 19, zoomControl: false });
    map.current.fitBounds(SAUDI_BOUNDS);
    cluster.current = new MarkerClusterGroup({
      maxClusterRadius: 55, showCoverageOnHover: false, spiderfyOnMaxZoom: false, zoomToBoundsOnClick: true, iconCreateFunction: clusterIcon,
    });
    // The package ships its own Leaflet typings, so bridge them to ours.
    map.current.addLayer(cluster.current as unknown as L.Layer);
    // Name chips only for the selected vehicle, or when zoomed in far enough not to overlap.
    const m = map.current;
    const toggleLabels = () => m.getContainer().classList.toggle('show-vehicle-labels', m.getZoom() >= LABEL_ZOOM);
    m.on('zoomend', toggleLabels);
    toggleLabels();
    onReady?.(m);
    fenceLayer.current = L.layerGroup().addTo(map.current);
    fitToMarkers.current = () => {
      const size = m.getSize();
      const pts = [...markers.current.values()].map((x) => x.getLatLng());
      if (size.x < 80 || size.y < 80 || pts.length === 0) return false;
      m.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 15 });
      return true;
    };
    // Fit once the container is real. When the rail opens or shuts the page frame insets itself, so
    // the container changes width; re-measuring keeps the tiles filling it, and the pan that follows
    // cancels the corner's move, so the ground under the map never slides sideways.
    let last = el.current.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const m = map.current;
      const node = el.current;
      if (!m || !node) return;
      const box = node.getBoundingClientRect();
      const dx = Math.round(box.left - last.left);
      const dy = Math.round(box.top - last.top);
      last = box;
      if (!fitted.current) { fitted.current = fitToMarkers.current(); return; }
      if (!dx && !dy) return;
      m.invalidateSize({ pan: false, animate: false });
      m.panBy([dx, dy], { animate: false });
    });
    observer.observe(el.current);
    return () => { observer.disconnect(); trailLine.current = undefined; map.current?.remove(); map.current = undefined; markers.current.clear(); cluster.current = undefined; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    tiles.current = addMapLayer(m, layer);
    tiles.current.bringToBack();
  }, [layer]);

  useEffect(() => {
    const g = fenceLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const f of fences) {
      L.circle([f.centerLat, f.centerLon], { radius: f.radiusM, color: '#f2b632', weight: 2, fillOpacity: 0.12, interactive: false }).bindTooltip(f.name).addTo(g);
    }
  }, [fences]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!trailLine.current) trailLine.current = L.polyline([], { color: '#2f7cff', weight: 4, opacity: 0.85, interactive: false }).addTo(m);
    trailLine.current.setLatLngs(trail);
  }, [trail]);

  useEffect(() => {
    const m = map.current;
    if (!m || fitSignal === 0) return;
    const pts = [...markers.current.values()].map((x) => x.getLatLng());
    if (pts.length > 0) { m.invalidateSize(); m.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 15 }); }
  }, [fitSignal]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const live = new Set<string>();
    for (const v of vehicles) {
      if (v.lat === null || v.lon === null) continue;
      live.add(v.id);
      const icon = vehicleIcon(v.status, v.heading ?? 0, v.id === selectedId, { name: v.name, speedKmh: v.speedKmh, unit: unit });
      const existing = markers.current.get(v.id);
      if (existing) { existing.setLatLng([v.lat, v.lon]); existing.setIcon(icon); cluster.current?.refreshClusters(existing); }
      else markers.current.set(v.id, L.marker([v.lat, v.lon], { icon }).on('click', () => onSelectRef.current(v.id)));
      if (!existing) cluster.current?.addLayer(markers.current.get(v.id)!);
    }
    for (const [id, marker] of markers.current) if (!live.has(id)) { cluster.current?.removeLayer(marker); markers.current.delete(id); }

    if (!fitted.current && live.size > 0) {
      // The panel and rail take part of the map, and the container may still be settling on first paint.
      requestAnimationFrame(() => { m.invalidateSize(); fitted.current = fitToMarkers.current(); });
    }
  }, [vehicles, selectedId, unit]);

  useEffect(() => {
    const v = vehicles.find((x) => x.id === selectedId);
    if (v && v.lat !== null && v.lon !== null) map.current?.panTo([v.lat, v.lon]);
    // Only re-centre when the selection changes, not on every live update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Following a vehicle: recentre on every position update, at least at street level.
  useEffect(() => {
    if (!followId) return;
    const v = vehicles.find((x) => x.id === followId);
    const m = map.current;
    if (!m || !v || v.lat === null || v.lon === null) return;
    m.setView([v.lat, v.lon], Math.max(m.getZoom(), 15));
  }, [followId, vehicles]);

  return <div ref={el} className="h-full w-full" />;
}
