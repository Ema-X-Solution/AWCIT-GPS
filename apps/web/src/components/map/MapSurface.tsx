'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type L from 'leaflet';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useTrail } from '@/lib/use-trail';
import { useVehicles } from '@/lib/use-vehicles';
import { parseFilter, toQuery } from '../vehicles/filter/vehicleFilter';
import type { Geofence, Vehicle } from '@/lib/types';
import type { TrailPoint } from '@/lib/use-trail';
import { useGeofences } from '@/lib/use-geofences';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { FullscreenIcon } from '../ui/icons';
import { ThemeToggle } from '../ui/ThemeToggle';
import { MENU_ICONS } from '../ui/menu-icons';
import { vehicleMenuItems } from '../vehicles/menu/vehicleMenuItems';
import { applyFilter, type VehicleFilter } from '../vehicles/filter/vehicleFilter';
import { MAP_TOOL_BUTTON } from './LayerToggle';
import { MapRail } from './MapRail';
import { DEFAULT_MAP_LAYER, MapLayer } from './layer-options';
import { DEFAULT_MAP_TOOLS, MapTools } from './map-tools';

// Leaflet touches `window`, so it only loads in the browser.
const MapView = dynamic(() => import('./MapView'), { ssr: false });

/** Where the rail's switches are kept between visits. */
const TOOLS_KEY = 'awcit.map-tools';

/**
 * The one map of the signed-in shell.
 *
 * The platform we mirror keeps a single map under every screen: the sections are panels and
 * overlays over it, and moving between them changes the panel, never the map. So the map is
 * mounted here once, above the routes, and kept while they change: the same Leaflet instance, the
 * same tiles, the same centre and zoom, the same cars and their live markers.
 *
 * Everything the map itself needs - the fleet, the filters, the selection, the layers, the trail -
 * lives here, so a section can read it and draw on top of it without owning a map of its own.
 */
export interface MapSurfaceValue {
  /** The live Leaflet map, once it is built. Null for the first render, and during server rendering. */
  map: L.Map | null;
  vehicles: Vehicle[];
  /** The vehicles the map draws: the list's filter, the group switches and the per-vehicle switches applied. */
  mapVehicles: Vehicle[];
  loading: boolean;
  reload: () => Promise<void>;
  filter: VehicleFilter;
  setFilter: (next: VehicleFilter) => void;
  selectedId: string | null;
  /** The vehicle whose name bubble is up: a real tap on that marker's arrow, nothing else. */
  bubbleId: string | null;
  followId: string | null;
  /** Selects a vehicle the way the list and the markers do: choosing it again lets go of it. */
  select: (id: string, from?: 'marker' | 'cluster' | 'list') => void;
  clearSelection: () => void;
  setFollowId: (id: string | null) => void;
  hiddenVehicles: string[];
  toggleVehicle: (id: string) => void;
  setGroupVisible: (ids: string[], visible: boolean) => void;
  fences: Geofence[];
  /** A screen that draws the zones itself (the geofences screen) turns the shell's own drawing off. */
  ownFences: (on: boolean) => void;
  layer: MapLayer;
  setLayer: (layer: MapLayer) => void;
  tools: MapTools;
  setTools: React.Dispatch<React.SetStateAction<MapTools>>;
  /** The vehicle whose edit dialog is open; the vehicles screen draws the dialog. */
  editingVehicleId: string | null;
  setEditingVehicleId: (id: string | null) => void;
}

const SurfaceContext = createContext<MapSurfaceValue | null>(null);

/** The shell's map. Throws outside the signed-in shell, where there is no map to draw on. */
export function useMapSurface(): MapSurfaceValue {
  const value = useContext(SurfaceContext);
  if (!value) throw new Error('useMapSurface must be used inside the app shell');
  return value;
}

export function MapSurface({ children }: { children: React.ReactNode }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { vehicles, loading, reload } = useVehicles();
  // The filter of the vehicles screen, read from the URL and written back to it, so a refresh or a
  // shared link opens the same view and the map and the list always agree. It is read from the
  // window rather than through the router's params: the shell is above the routes, and asking the
  // router for the query there would hold every screen back until it hydrated.
  const [filter, setFilterState] = useState<VehicleFilter>(() => parseFilter(new URLSearchParams()));
  const [hiddenVehicles, setHiddenVehicles] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bubbleId, setBubbleId] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [layer, setLayer] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const [tools, setTools] = useState<MapTools>(DEFAULT_MAP_TOOLS);
  const [fences, setFences] = useState<Geofence[]>([]);
  const [shellFences, setShellFences] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [map, setMap] = useState<L.Map | null>(null);
  /** The map bubble's three-dot menu: which vehicle, and where its button sits. */
  const [bubbleMenu, setBubbleMenu] = useState<{ id: string; top: number; right: number; bottom: number; left: number } | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  // The rail's switches survive a reload: read once on mount (never during render, so the server and
  // the first client render agree) and write on every change. Per browser, not per account.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(TOOLS_KEY);
      if (raw) setTools({ ...DEFAULT_MAP_TOOLS, ...(JSON.parse(raw) as Partial<MapTools>) });
    } catch { /* a blocked or full store just means the defaults */ }
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem(TOOLS_KEY, JSON.stringify(tools)); } catch { /* nothing to do */ }
  }, [tools]);

  // The zones come from the page's shared copy: the map, the panel and the alerts screen all want
  // the same list, and reading it once keeps one request on the wire.
  const { fences: sharedFences } = useGeofences();
  useEffect(() => { setFences(sharedFences); }, [sharedFences]);

  // The history screen lays one vehicle's day over this same map (HistoryLayer draws through
  // useMapSurface). The fleet's arrows are the present: a car moving now would be painted on top of
  // its own past, and following it would drag the map off the day the operator is reading. So the
  // live layer - arrows, follow and the live trail - is off while that screen is open, and comes back
  // the moment it closes.
  const replaying = (pathname ?? '').startsWith('/history');
  const mapVehicles = useMemo(
    () => (replaying ? NO_VEHICLES : applyFilter(vehicles, filter, 'map').filter((v) => !hiddenVehicles.includes(v.id))),
    [replaying, vehicles, filter, hiddenVehicles],
  );
  const selected = vehicles.find((v) => v.id === selectedId) ?? null;
  const bubble = bubbleId === selectedId ? bubbleId : null;
  const following = vehicles.find((v) => v.id === followId) ?? null;
  const trail = useTrail(selected);

  // The query belongs to the screen: the filter of the vehicles list, "follow" from a row's link, and
  // an edit asked for from another screen. Re-read on every route change, and on a history move.
  useEffect(() => {
    const read = () => {
      const params = new URLSearchParams(window.location.search);
      setFilterState(parseFilter(params));
      const follow = params.get('follow');
      if (follow) { setSelectedId(follow); setFollowId(follow); }
      const edit = params.get('edit');
      if (edit) setEditingVehicleId(edit);
    };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [pathname]);

  const setFilter = useCallback((next: VehicleFilter) => {
    setFilterState(next);
    router.replace(`${pathname}${toQuery(next)}`, { scroll: false });
  }, [pathname, router]);

  /**
   * A row or a marker selects the vehicle; choosing it again closes the card.
   * `from` says which control asked: only the marker's own tap raises the name bubble.
   */
  // The selection as it stands, read outside the state updater: choosing a vehicle writes three
  // pieces of state at once, and a write from inside an updater is a write during another component's
  // render.
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  const select = useCallback((id: string, from: 'marker' | 'cluster' | 'list' = 'list') => {
    const closing = selectedRef.current === id;
    setSelectedId(closing ? null : id);
    setBubbleId(from === 'marker' && !closing ? id : null);
    // Picking a vehicle is the same act as following it, as the reference does: one click on the car
    // in the list or on the map starts the tracking. Choosing one that is already open lets go of it.
    setFollowId(closing ? null : id);
  }, []);

  const clearSelection = useCallback(() => { setBubbleId(null); setSelectedId(null); }, []);

  const toggleVehicle = useCallback((id: string) => {
    setHiddenVehicles((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]));
  }, []);
  const setGroupVisible = useCallback((ids: string[], visible: boolean) => {
    setHiddenVehicles((h) => (visible ? h.filter((x) => !ids.includes(x)) : [...new Set([...h, ...ids])]));
  }, []);
  const ownFences = useCallback((on: boolean) => setShellFences(!on), []);

  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  }

  const value: MapSurfaceValue = {
    map, vehicles, mapVehicles, loading, reload, filter, setFilter,
    selectedId, bubbleId, followId, select, clearSelection, setFollowId,
    hiddenVehicles, toggleVehicle, setGroupVisible,
    fences, ownFences, layer, setLayer, tools, setTools,
    editingVehicleId, setEditingVehicleId,
  };

  return (
    <SurfaceContext.Provider value={value}>
      {/* The one map, under every screen. It keeps the shut rail's 65px inset so its width and its
          centre never move when the rail opens: the panel draws over it. On a screen that has no map
          it is still mounted, only hidden, so coming back is the same map and not a new one. */}
      <div className="absolute inset-0 z-[1] md:ps-[65px]"
        style={{ visibility: MAP_ROUTES.has(pathname ?? '') ? 'visible' : 'hidden' }}
        aria-hidden={!MAP_ROUTES.has(pathname ?? '')}>
      <div className="relative h-full w-full overflow-hidden">
        <MapView vehicles={mapVehicles} selectedId={selectedId} bubbleId={bubble} onSelect={select}
          onMenu={(id, rect) => setBubbleMenu({ id, ...rect })}
          onMapClick={clearSelection} layer={layer}
          onReady={(m) => { mapRef.current = m; setMap(m); }} fitSignal={fitSignal}
          fences={shellFences ? fences : NO_FENCES} trail={replaying ? NO_TRAIL : trail} trailColor={selected?.trailColor}
          followId={replaying ? null : followId} tools={tools} />

        {/* The screen's top corner, in the reference's own order: full screen beside the language and
            the light/dark switch, on the page's inline-end edge. */}
        {!OWN_RAIL_ROUTES.has(pathname ?? '') && (
          <div className="absolute end-[60px] top-3 z-[1000] flex items-center gap-2">
            <button type="button" onClick={fullscreen} data-app-fullscreen title={t.map.fullscreen} aria-label={t.map.fullscreen}
              className={MAP_TOOL_BUTTON}>
              <FullscreenIcon className="size-4" />
            </button>
            <ThemeToggle className={MAP_TOOL_BUTTON} />
            <LanguageSwitcher variant="pill" />
          </div>
        )}

        {/* Tool rail on the inline-end edge of the map. */}
        {!OWN_RAIL_ROUTES.has(pathname ?? '') && <MapRail tools={tools}
          onToggle={(key) => setTools((s) => {
            const next = { ...s, [key]: !s[key] };
            // The bubble switch decides the bubbles: off takes every one of them away, the tapped
            // one included, so a tap on the rail closes what it opened.
            if (key === 'names' && !next.names) setBubbleId(null);
            return next;
          })}
          onFit={() => setFitSignal((n) => n + 1)}
          onZoomIn={() => mapRef.current?.zoomIn()} onZoomOut={() => mapRef.current?.zoomOut()}
          onFullscreen={fullscreen} layer={layer} onLayer={setLayer} />}

        {following && (
          <div className="pointer-events-none absolute inset-x-0 top-3 z-[1000] flex justify-center">
            <div className="pointer-events-auto flex items-center gap-2 rounded-xl bg-shell px-3 py-2 text-[12.5px] font-semibold text-ink shadow-xl ring-1 ring-line">
              <span className="truncate">{t.follow.on(following.name)}</span>
              <button onClick={() => setFollowId(null)} className="shrink-0 rounded-lg px-2 py-1 text-[11.5px] font-medium text-ink-dim transition hover:bg-shell-2 hover:text-ink">{t.follow.stop}</button>
            </div>
          </div>
        )}

        {bubbleMenu && (() => {
          const menuVehicle = vehicles.find((v) => v.id === bubbleMenu.id);
          if (!menuVehicle) return null;
          const width = 196;
          const left = Math.max(8, Math.min(bubbleMenu.right - width, window.innerWidth - width - 8));
          const items = vehicleMenuItems(menuVehicle, t, {
            onEdit: (id) => { setBubbleMenu(null); setEditingVehicleId(id); },
            onFollow: (id) => { setBubbleMenu(null); setSelectedId(id); setFollowId(id); },
            onAlerts: () => { setBubbleMenu(null); router.push('/alerts'); },
          });
          return (
            <>
              <div className="fixed inset-0 z-[2400]" onMouseDown={() => setBubbleMenu(null)} />
              <div className="fixed z-[2500] flex w-[196px] flex-col rounded-[10px] bg-shell p-1 shadow-[rgba(60,66,87,0.2)_0_15px_35px,rgba(0,0,0,0.08)_0_5px_15px] ring-1 ring-line"
                style={{ top: bubbleMenu.bottom + 4, left }}>
                {items.map((it) => {
                  const Glyph = it.icon ? MENU_ICONS[it.icon] : null;
                  const body = (
                    <>
                      <span className="grid size-4 shrink-0 place-items-center text-ink-dim">{Glyph ? <Glyph className="size-4" /> : null}</span>
                      <span className="min-w-0 flex-1 truncate text-start">{it.label}</span>
                      {it.soon && <span className="shrink-0 rounded bg-shell-2 px-1 text-[10px] text-ink-dim">{t.nav.soon}</span>}
                    </>
                  );
                  return it.href ? (
                    <Link key={it.key} href={it.href} onClick={() => setBubbleMenu(null)}
                      className="flex h-[34px] items-center gap-2 rounded-lg px-2 text-[12px] text-ink hover:bg-shell-2">{body}</Link>
                  ) : (
                    <button key={it.key} type="button" disabled={it.soon} onClick={() => { if (!it.soon) it.onSelect?.(); }}
                      className={`flex h-[34px] items-center gap-2 rounded-lg px-2 text-[12px] text-ink ${it.soon ? 'cursor-not-allowed opacity-60' : 'hover:bg-shell-2'}`}>{body}</button>
                  );
                })}
              </div>
            </>
          );
        })()}
      </div>
      </div>
      {children}
    </SurfaceContext.Provider>
  );
}

const NO_FENCES: Geofence[] = [];
/** No arrows and no trail: what the map draws on the history screen, which has its own day to show. */
const NO_VEHICLES: Vehicle[] = [];
const NO_TRAIL: TrailPoint[] = [];

/**
 * The screens that draw over the one map. The map is mounted for the whole shell and kept while the
 * operator moves between these.
 */
const MAP_ROUTES = new Set(['/', '/activation', '/alerts', '/tasks', '/geofences', '/landmarks', '/roads', '/history']);

/** Screens that draw their own tool rail in the map's corner: the main rail steps aside there. */
const OWN_RAIL_ROUTES = new Set(['/history']);
