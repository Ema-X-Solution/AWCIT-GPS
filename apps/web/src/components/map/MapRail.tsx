'use client';
import { useT } from '@/lib/i18n';
import { BubbleIcon, CarIcon, ClusterIcon, FenceIcon, FitIcon, FullscreenIcon, MinusIcon, PoiIcon, PlusIcon, RoadIcon, RouteIcon, TrailIcon } from '../ui/icons';
import { LayerToggle } from './LayerToggle';
import type { MapLayer } from './layer-options';
import type { MapTools } from './map-tools';

/**
 * The platform's rail: one rounded plate per group, white cells stacked edge to edge with a 1px
 * hairline between them, and the tool that is switched on sits on the brand colour. The tokens
 * re-point in dark mode, so the same markup is white in light and night-blue in dark.
 */
const GROUP =
  'overflow-hidden rounded-[10px] bg-shell shadow-[0_5px_15px_rgba(0,0,0,0.08),0_15px_35px_rgba(60,66,87,0.12),0_2px_9px_rgba(0,0,0,0.15)] [&>*:last-child]:border-b-0';
const CELL = 'grid size-9 place-items-center border-b border-row-divider text-ink transition hover:bg-shell-2';
const ON = 'bg-brand text-white hover:bg-brand';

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
      className={tools[key] ? `${CELL} ${ON}` : CELL}>
      <Icon className="size-4" />
    </button>
  );

  return (
    <div className="absolute end-3 top-1/2 z-[1000] flex -translate-y-1/2 flex-col gap-2" role="toolbar" aria-label={t.map.tools}>
      <div className={`${GROUP} hidden md:block`}>
        <button className={CELL} title={t.map.fullscreen} aria-label={t.map.fullscreen} onClick={onFullscreen}>
          <FullscreenIcon className="size-4" />
        </button>
      </div>
      <div className={GROUP}>
        <LayerToggle rail layer={layer} onChange={onLayer} />
      </div>
      <div className={GROUP}>
        {toggle('cluster', t.map.cluster, ClusterIcon)}
        <button className={CELL} title={t.map.fitAll} aria-label={t.map.fitAll} onClick={onFit}>
          <FitIcon className="size-4" />
        </button>
        {toggle('objects', t.map.objects, CarIcon)}
        {toggle('geofences', t.map.geofences, FenceIcon)}
        {toggle('routes', t.map.routes, RouteIcon)}
        {toggle('poi', t.map.poi, PoiIcon)}
        {/* The bubble switch, in the platform's own dress: its 36px cell, filled with the brand
            colour and a white glyph when it is on, plain with a hover when it is off. */}
        <button type="button" title={t.map.names} aria-label={t.map.names} aria-pressed={tools.names}
          onClick={() => onToggle('names')}
          className={`grid size-9 place-items-center border-b border-row-divider transition ${tools.names ? 'bg-[#0AA5CA] text-white' : 'text-ink hover:bg-shell-2'}`}>
          <BubbleIcon className="size-[14px]" />
        </button>
        {toggle('trail', t.map.trail, TrailIcon)}
        {toggle('traffic', t.map.traffic, RoadIcon)}
      </div>
      <div className={GROUP}>
        <button className={CELL} title={t.map.zoomIn} aria-label={t.map.zoomIn} onClick={onZoomIn}>
          <PlusIcon className="size-4" />
        </button>
        <button className={CELL} title={t.map.zoomOut} aria-label={t.map.zoomOut} onClick={onZoomOut}>
          <MinusIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}
