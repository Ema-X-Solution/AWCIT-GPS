'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LayersIcon } from '../ui/icons';
import { MAP_LAYER_ORDER, MapLayer } from './layers';

/** Dark square button used by every map control, so the toolbar looks the same everywhere. */
export const MAP_TOOL_BUTTON =
  'grid size-10 place-items-center rounded-lg border border-navy-700 bg-navy-900/95 text-silver shadow-xl backdrop-blur hover:bg-navy-800';

interface Props {
  layer: MapLayer;
  onChange: (layer: MapLayer) => void;
  className?: string;
}

/** Layers button that opens a small menu to pick the base map: hybrid satellite, street, or satellite with Arabic names. */
export function LayerToggle({ layer, onChange, className = '' }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Any click outside the picker closes it.
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={t.map.layers}
        aria-label={t.map.layers}
        aria-expanded={open}
        className={MAP_TOOL_BUTTON}
      >
        <LayersIcon />
      </button>
      {open && (
        <div className="absolute end-full top-0 me-2 flex w-44 flex-col gap-1 rounded-lg border border-navy-700 bg-navy-900/95 p-2 shadow-xl backdrop-blur">
          {MAP_LAYER_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id);
                setOpen(false);
              }}
              className={`rounded-md px-3 py-2 text-start text-sm ${
                id === layer ? 'bg-gold/20 font-bold text-gold' : 'text-silver hover:bg-navy-800'
              }`}
            >
              {t.map[id]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
