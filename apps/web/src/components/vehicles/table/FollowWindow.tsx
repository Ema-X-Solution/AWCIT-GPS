'use client';
import L from 'leaflet';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import type { TrackPoint, Vehicle } from '@/lib/types';
import { addMapLayer, DEFAULT_MAP_LAYER } from '@/components/map/layers';
import { FollowGlyph, MinusGlyph, TimesGlyph } from '@/components/ui/glyphs';

/** The platform's own red arrow, 28px, drawn from its icon font. */
const arrowIcon = () => L.divIcon({
  className: '',
  html: `<svg width="28" height="28" viewBox="0 0 1024 1024" style="display:block;filter:drop-shadow(0 1px 2px rgba(10,21,48,.35))"><g transform="translate(0 1024) scale(1 -1)"><path fill="#FF0000" d="M510 448H128Q138 448 115 448Q107 448 102 448Q94 449 89 451Q82 452 78 456Q62 469 51 482Q37 499 34 514Q34 515 34 516V517Q34 529 43 547Q49 559 60 576Q64 583 75 588Q82 592 94 596Q352 702 481 755Q697 843 870 912Q874 914 882 917Q890 920 894 922Q900 924 906 925Q912 926 918 926Q932 926 945 920Q957 915 968 904Q979 892 984 881Q990 868 990 855Q990 849 988 842Q987 835 984 828Q971 793 953 749Q942 722 920 668Q877 564 792 355Q707 146 664 42Q662 38 656 26Q652 16 649 11Q644 2 640 -4Q629 -17 615 -24Q600 -30 585 -30Q563 -30 545 -19Q526 -7 518 14Q514 25 512 39Q510 51 510 64Z"/></g></svg>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

const HEADER = 38;
const MIN_W = 320;
const MIN_H = 200;
/** The four 5px grips the platform draws along the window's edges. */
const EDGES = [
  { key: 'l', cls: 'absolute inset-y-0 left-0 w-[5px] cursor-ew-resize' },
  { key: 'r', cls: 'absolute inset-y-0 right-0 w-[5px] cursor-ew-resize' },
  { key: 't', cls: 'absolute inset-x-0 top-0 h-[5px] cursor-ns-resize' },
  { key: 'b', cls: 'absolute inset-x-0 bottom-0 h-[5px] cursor-ns-resize' },
] as const;

/**
 * The window the platform opens on «إتبع»: a small floating map over the screen the operator is
 * already on, with the vehicle's own arrow and the trail it left, a minimise, a close, and the four
 * edge grips that move and resize it.
 */
export function FollowWindow({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const t = useT();
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const trail = useRef<L.Polyline | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const [away, setAway] = useState(false);
  const [box, setBox] = useState({ x: 390, y: 178, w: 500, h: 364 });
  const [at, setAt] = useState<{ lat: number; lon: number } | null>(
    typeof vehicle.lat === 'number' && typeof vehicle.lon === 'number' ? { lat: vehicle.lat, lon: vehicle.lon } : null);

  // The map is built once; the arrow and the trail move on every reading.
  useEffect(() => {
    if (!mapEl.current || map.current || away) return;
    const m = L.map(mapEl.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    map.current = m;
    addMapLayer(m, DEFAULT_MAP_LAYER);
    m.setView([at?.lat ?? 24.7, at?.lon ?? 46.7], at ? 15 : 6);
    marker.current = L.marker([at?.lat ?? 24.7, at?.lon ?? 46.7], { icon: arrowIcon(), interactive: false }).addTo(m);
    return () => { m.remove(); map.current = null; marker.current = null; trail.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away]);

  useEffect(() => {
    if (!map.current || !at) return;
    marker.current?.setLatLng([at.lat, at.lon]);
    map.current.setView([at.lat, at.lon], Math.max(map.current.getZoom(), 14));
  }, [at]);

  // A resized window hands Leaflet a new size, or the map keeps drawing at the old one.
  useEffect(() => { map.current?.invalidateSize(); }, [box.w, box.h, away]);

  // The trail behind the vehicle: the last two hours of its own positions, in the platform's green.
  useEffect(() => {
    let alive = true;
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 3_600_000);
    api<TrackPoint[]>(`/vehicles/${vehicle.id}/positions?from=${from.toISOString()}&to=${to.toISOString()}&limit=500`)
      .then((points) => {
        if (!alive || !map.current || points.length < 2) return;
        const line = points.map((p) => [p.lat, p.lon] as [number, number]);
        if (trail.current) map.current.removeLayer(trail.current);
        trail.current = L.polyline(line, { color: '#33CC33', weight: 3 }).addTo(map.current);
        const last = points[points.length - 1];
        setAt({ lat: last.lat, lon: last.lon });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [vehicle.id]);

  /** Drag the header to move the window, a grip to resize it, all kept inside the viewport. */
  const start = useCallback((mode: 'move' | 'l' | 'r' | 't' | 'b', e: React.MouseEvent) => {
    e.preventDefault();
    const origin = { ...box, mx: e.clientX, my: e.clientY };
    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - origin.mx;
      const dy = ev.clientY - origin.my;
      const maxW = window.innerWidth - 8;
      const maxH = window.innerHeight - 8;
      setBox((b) => {
        if (mode === 'move') {
          return { ...b,
            x: Math.min(Math.max(8, origin.x + dx), Math.max(8, window.innerWidth - b.w - 8)),
            y: Math.min(Math.max(8, origin.y + dy), Math.max(8, window.innerHeight - HEADER - 8)) };
        }
        if (mode === 'l') {
          const w = Math.min(Math.max(MIN_W, origin.w - dx), origin.x + origin.w - 8);
          return { ...b, w, x: origin.x + origin.w - w };
        }
        if (mode === 'r') return { ...b, w: Math.min(Math.max(MIN_W, origin.w + dx), maxW - origin.x) };
        if (mode === 't') {
          const h = Math.min(Math.max(MIN_H, origin.h - dy), origin.y + origin.h - 8);
          return { ...b, h, y: origin.y + origin.h - h };
        }
        return { ...b, h: Math.min(Math.max(MIN_H, origin.h + dy), maxH - origin.y) };
      });
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [box]);

  return (
    <div role="dialog" aria-label={`${t.menu.followShort} ${vehicle.name}`}
      className="fixed z-[9000] flex flex-col overflow-hidden rounded-xl bg-shell"
      style={{ top: box.y, left: box.x, width: box.w, height: away ? HEADER : box.h,
        boxShadow: '0 2px 9px rgba(0,0,0,.25), 0 15px 35px rgba(60,66,87,.16), 0 5px 15px rgba(0,0,0,.08)' }}>
      <div className="flex h-[38px] shrink-0 cursor-move select-none items-center gap-2 px-3"
        onMouseDown={(e) => start('move', e)}>
        <FollowGlyph className="size-3.5 shrink-0 text-[#0aa5ca]" />
        <span className="shrink-0 text-[13px] font-semibold text-[#0aa5ca]">{t.menu.followShort}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-[#30313d]">{vehicle.name}</span>
        <button type="button" onMouseDown={(e) => e.stopPropagation()} onClick={() => setAway((a) => !a)}
          aria-label={t.common.close} title="−" className="grid size-5 shrink-0 place-items-center text-muted hover:text-ink">
          <MinusGlyph className="size-3" />
        </button>
        <button type="button" onMouseDown={(e) => e.stopPropagation()} onClick={onClose}
          aria-label={t.common.close} title={t.common.close} className="grid size-5 shrink-0 place-items-center text-muted hover:text-ink">
          <TimesGlyph className="size-3" />
        </button>
      </div>
      {!away && (
        <div className="relative min-h-0 flex-1">
          <div ref={mapEl} className="absolute inset-0" />
        </div>
      )}
      {!away && EDGES.map((edge) => (
        <span key={edge.key} aria-hidden className={edge.cls} onMouseDown={(e) => start(edge.key, e)} />
      ))}
    </div>
  );
}
