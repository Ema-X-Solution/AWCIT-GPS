'use client';
import { useT } from '@/lib/i18n';
import { CarIcon, ClusterIcon, FenceIcon, FitIcon, FullscreenIcon, ListIcon, MinusIcon, PoiIcon, PlusIcon, RoadIcon, RouteIcon, TrailIcon } from '../ui/icons';
import { LayerToggle } from './LayerToggle';
import type { MapLayer } from './layers';
import type { MapTools } from './map-tools';

/** The rail's button, and the same button switched on: it sits on the brand colour, as the platform shows an active tool. */
const BTN = 'grid size-9 place-items-center rounded-[10px] shadow-xl ring-1 backdrop-blur transition';
const OFF = `${BTN} bg-navy-900/95 text-silver ring-white/10 hover:bg-navy-800`;
const ON = `${BTN} bg-brand text-white ring-brand/50 hover:bg-brand`;

interface Props {
  tools: MapTools;
  onToggle: (key: keyof MapTools) => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFullscreen: () => void;
  layer: MapLayer;
  onLayer: (layer: MapLayer) => void;
}

/**
 * The tool rail on the edge of the map, in the platform's own order: full screen, map type,
 * cluster, fit, vehicles, geofences, routes, POI, names, trail, traffic, then zoom in and out.
 */
export function MapRail({ tools, onToggle, onFit, onZoomIn, onZoomOut, onFullscreen, layer, onLayer }: Props) {
  const t = useT();
  const toggle = (key: keyof MapTools, label: string, Icon: (p: { className?: string }) => React.ReactElement) => (
    <button type="button" title={label} aria-label={label} aria-pressed={tools[key]} onClick={() => onToggle(key)}
      className={tools[key] ? ON : OFF}>
      <Icon className="size-3.5" />
    </button>
  );

  return (
    <div className="absolute right-3 top-1/2 z-[1000] flex -translate-y-1/2 flex-col gap-1.5" role="toolbar" aria-label={t.map.tools}>
      <button className={`${OFF} hidden md:grid`} title={t.map.fullscreen} aria-label={t.map.fullscreen} onClick={onFullscreen}><FullscreenIcon className="size-3.5" /></button>
      <LayerToggle rail layer={layer} onChange={onLayer} />
      {toggle('cluster', t.map.cluster, ClusterIcon)}
      <button className={OFF} title={t.map.fitAll} aria-label={t.map.fitAll} onClick={onFit}><FitIcon className="size-3.5" /></button>
      {toggle('objects', t.map.objects, CarIcon)}
      {toggle('geofences', t.map.geofences, FenceIcon)}
      {toggle('routes', t.map.routes, RouteIcon)}
      {toggle('poi', t.map.poi, PoiIcon)}
      {toggle('names', t.map.names, ListIcon)}
      {toggle('trail', t.map.trail, TrailIcon)}
      {toggle('traffic', t.map.traffic, RoadIcon)}
      <button className={OFF} title={t.map.zoomIn} aria-label={t.map.zoomIn} onClick={onZoomIn}><PlusIcon className="size-3.5" /></button>
      <button className={OFF} title={t.map.zoomOut} aria-label={t.map.zoomOut} onClick={onZoomOut}><MinusIcon className="size-3.5" /></button>
    </div>
  );
}
