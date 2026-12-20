'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { InfoIcon } from '../ui/icons';

/**
 * Where the credit button sits. `auto` is the corner the map ships with; the other two pin one
 * corner outright, for a map that has a different corner free.
 */
export type AttributionPlacement = 'auto' | 'bottom-end' | 'top-end';

/**
 * The provider credit, folded into one small button.
 *
 * Leaflet asks for its own credit and the tile provider asks for its own line, and both have to stay
 * reachable. The strip along the bottom of the map printed them all the time and took a band of the
 * map to do it; here the same text - links and all - lives one tap away in a popover, and the button
 * itself is small. The popover keeps the dark navy surface the strip used, in both themes, because it
 * has to read over bright sand and over night imagery alike.
 */
/**
 * Whether the credit button is drawn at all.
 *
 * Switched off on the operator's word: the small "i" that opens the credit popover is hidden on every
 * map. The component and its popover stay in place, so putting it back is this one line.
 */
export const SHOW_MAP_INFO = false;

export function MapAttribution({ html, placement }: { html: string; placement: AttributionPlacement }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // A tap anywhere else, or Escape, closes it: the map under it stays usable while it is open.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  // Hidden for now: the switch is read here, after every hook has run, so the component stays legal.
  if (!SHOW_MAP_INFO) return null;

  const credits = `<a href="https://leafletjs.com/" target="_blank" rel="noreferrer">Leaflet</a> | ${html}`;
  // One corner stays free in every state: on a phone the tool rail owns the middle of the end edge,
  // the selected vehicle's cards own the bottom and the menu button owns the bottom-start corner; on
  // a wide screen the cards own the bottom too. Top-end, under the theme and language controls, is
  // the corner nothing else claims. The skin follows the width: a small disc over the imagery on a
  // phone, the app's own white control on a wide screen.
  const spot = placement === 'bottom-end' ? 'bottom-3 end-3' : 'end-3 top-16';
  const pop = placement === 'bottom-end' ? 'end-0 bottom-full mb-2' : 'end-11 top-full mt-2';

  return (
    // Above the panels: on the landmarks and geofences screens the list panel is open by default and
    // owns the top of a phone, so the button and its popover have to sit over it to stay reachable.
    <div ref={box} className={`absolute z-[1200] ${spot}`}>
      <button type="button" aria-label={t.map.attribution} title={t.map.attribution} aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid size-6 place-items-center rounded-full bg-[rgba(6,13,31,0.78)] text-silver ring-1 ring-white/25 transition hover:bg-[rgba(6,13,31,0.94)] md:size-10 md:rounded-xl md:bg-shell md:text-ink md:shadow-xl md:ring-line md:hover:bg-shell-2">
        <InfoIcon className="size-3.5 md:size-5" />
      </button>
      {open && (
        <div role="dialog" aria-label={t.map.attribution}
          className={`absolute w-[248px] rounded-[10px] bg-[rgba(6,13,31,0.94)] px-2.5 py-2 text-[11px] leading-[1.6] text-silver-dim shadow-xl ring-1 ring-white/15 [&_a]:text-silver [&_a]:underline [&_a]:decoration-silver/40 ${pop}`}
          dangerouslySetInnerHTML={{ __html: credits }} />
      )}
    </div>
  );
}
