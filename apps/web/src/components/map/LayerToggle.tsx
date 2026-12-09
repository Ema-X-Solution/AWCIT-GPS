'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LayersIcon } from '../ui/icons';
import { MAP_LAYER_ORDER, MapLayer } from './layers';

/** Light square button used by the controls that float over the map. */
export const MAP_TOOL_BUTTON =
  'grid size-10 place-items-center rounded-xl bg-shell text-ink shadow-xl ring-1 ring-line hover:bg-shell-2';

/** Cell of the map tool rail: it carries the hairline that separates it from the cell below. */
export const MAP_RAIL_BUTTON =
  'grid size-9 place-items-center border-b border-row-divider text-ink transition hover:bg-shell-2';

interface Props {
  layer: MapLayer;
  onChange: (layer: MapLayer) => void;
  className?: string;
  /** Sit in the tool rail on the map edge instead of the light corner controls. */
  rail?: boolean;
}

/** Layers button that opens a small menu to pick the base map: hybrid satellite, street, or satellite with one language's names. */
export function LayerToggle({ layer, onChange, className = '', rail = false }: Props) {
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
        className={rail ? MAP_RAIL_BUTTON : MAP_TOOL_BUTTON}
      >
        <LayersIcon className={rail ? 'size-4' : 'size-5'} />
      </button>
      {open && (
        <div className={`absolute end-0 top-full z-10 mt-2 flex w-48 flex-col gap-0.5 rounded-xl bg-shell p-1.5 shadow-2xl ring-1 ring-line`}>
          {MAP_LAYER_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id);
                setOpen(false);
              }}
              className={`rounded-lg px-3 py-2 text-start text-[13px] transition ${
                id === layer ? 'bg-brand-soft font-bold text-brand-ink' : 'text-ink hover:bg-shell-2'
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
