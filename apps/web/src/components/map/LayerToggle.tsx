'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n';
import { LayersIcon } from '../ui/icons';
import { MAP_LAYER_ORDER, MapLayer } from './layer-options';

/** Light square button used by the controls that float over the map. */
export const MAP_TOOL_BUTTON =
  'grid size-10 place-items-center rounded-xl bg-shell text-ink shadow-xl ring-1 ring-line hover:bg-shell-2';

/** Cell of the map tool rail: it carries the hairline that separates it from the cell below. */
export const MAP_RAIL_BUTTON =
  'grid size-9 place-items-center border-b border-row-divider text-ink transition hover:bg-shell-2';

/** The menu's own width, in px: it is placed against the viewport, so it needs a fixed number. */
const MENU_WIDTH = 192;
/** Space kept between the button, the menu and the edge of the window. */
const GAP = 8;

interface Props {
  layer: MapLayer;
  onChange: (layer: MapLayer) => void;
  className?: string;
  /** Sit in the tool rail on the map edge instead of the light corner controls. */
  rail?: boolean;
}

/**
 * Layers button that opens a small menu to pick the base map: hybrid satellite, street, or satellite
 * with one language's names.
 *
 * The menu is rendered into the body and placed against the viewport, not inside the button's box.
 * In the rail it used to be clipped by the plate's rounded overflow, and in the corner controls it
 * opened below the bottom edge of the window, so either way the button looked dead. Now it opens
 * above the button when there is no room below, and stays inside the window.
 */
export function LayerToggle({ layer, onChange, className = '', rail = false }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const b = button.current?.getBoundingClientRect();
    if (!b) return;
    const height = menu.current?.offsetHeight ?? 0;
    const below = window.innerHeight - b.bottom - GAP;
    const above = b.top - GAP;
    const up = height > below && above > below;
    // RTL: line the menu's left edge up with the button's left edge is wrong, the button sits at the
    // end of the row, so align the two edges that face the same way as the page does.
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    const left = rtl ? b.right - MENU_WIDTH : b.left;
    setPos({
      top: up ? b.top - GAP - height : b.bottom + GAP,
      left: Math.min(Math.max(GAP, left), window.innerWidth - MENU_WIDTH - GAP),
    });
  }, []);

  // The menu is rendered hidden on the first pass so it can be measured, then placed before the
  // browser paints. Measuring a menu that did not exist yet read zero height and picked the wrong
  // side, which is what left it under the bottom edge on the live site.
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (button.current?.contains(target) || menu.current?.contains(target)) return;
      setOpen(false);
    };
    const onMove = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  return (
    <div className={`relative ${className}`}>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={t.map.layers}
        aria-label={t.map.layers}
        aria-expanded={open}
        className={rail ? MAP_RAIL_BUTTON : MAP_TOOL_BUTTON}
      >
        <LayersIcon className={rail ? 'size-4' : 'size-5'} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{
              top: pos?.top ?? 0,
              left: pos?.left ?? 0,
              width: MENU_WIDTH,
              // Hidden only for the measuring pass; placed before the next paint.
              visibility: pos ? 'visible' : 'hidden',
            }}
            className="fixed z-[2000] flex flex-col gap-0.5 rounded-xl bg-shell p-1.5 shadow-2xl ring-1 ring-line"
          >
            {MAP_LAYER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={id === layer}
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
          </div>,
          document.body,
        )}
    </div>
  );
}
