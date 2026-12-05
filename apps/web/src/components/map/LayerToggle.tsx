'use client';
import { t } from '@/lib/i18n';
import { LayersIcon } from '../ui/icons';
import { MapLayer, nextMapLayer } from './layers';

/** Dark square button used by every map control, so the toolbar looks the same everywhere. */
export const MAP_TOOL_BUTTON =
  'grid size-10 place-items-center rounded-lg border border-navy-700 bg-navy-900/95 text-silver shadow-xl backdrop-blur hover:bg-navy-800';

interface Props {
  layer: MapLayer;
  onChange: (layer: MapLayer) => void;
  className?: string;
}

/** One button that switches the base map between satellite and street. */
export function LayerToggle({ layer, onChange, className = '' }: Props) {
  const next = nextMapLayer(layer);
  const label = `${t.map.layers}: ${t.map[next]}`;
  return (
    <button type="button" onClick={() => onChange(next)} title={label} aria-label={label} className={`${MAP_TOOL_BUTTON} ${className}`}>
      <LayersIcon />
    </button>
  );
}
