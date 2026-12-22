'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type L from 'leaflet';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useTrail } from '@/lib/use-trail';
import { useVehicles } from '@/lib/use-vehicles';
import { useT } from '@/lib/i18n';
import { Geofence } from '@/lib/types';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { FullscreenIcon } from '../ui/icons';
import { ThemeToggle } from '../ui/ThemeToggle';
import { VehicleDialog } from '../vehicles/VehicleDialog';
import { ObjectWidgets } from '../vehicles/ObjectWidgets';
import { WidgetsDialog, WIDGETS_INITIAL, WidgetsState } from '../vehicles/WidgetsDialog';
import { VehicleListPanel } from '../vehicles/list/VehicleListPanel';
import { ActivationPanel } from '../devices/ActivationPanel';
import { CommandsPanel } from '../commands/CommandsPanel';
import { vehicleMenuItems } from '../vehicles/menu/vehicleMenuItems';
import { MENU_ICONS } from '../ui/menu-icons';
import { GroupDialog } from '../vehicles/groups/GroupDialog';
import { applyFilter } from '../vehicles/filter/vehicleFilter';
import { useVehicleFilter } from '@/lib/use-vehicle-filter';
import { useGroups } from '@/lib/use-groups';
import { CarIcon, ChevronIcon, KebabIcon, WidgetsIcon } from '../ui/icons';
import { MAP_TOOL_BUTTON } from './LayerToggle';
import { MapRail } from './MapRail';
import { DEFAULT_MAP_TOOLS, MapTools } from './map-tools';

/** Where the rail's switches are kept between visits. */
const WIDGETS_KEY = 'awcit.widgets';
const TOOLS_KEY = 'awcit.map-tools';
import { DEFAULT_MAP_LAYER, MapLayer } from './layer-options';

// Leaflet touches `window`, so it only loads in the browser.
const MapView = dynamic(() => import('./MapView'), { ssr: false });

const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

/**
 * The vehicles screen: the map fills the area, the vehicle panel floats beside the sidebar,
 * the tools sit on the inline-end edge and the selected vehicle's cards at the bottom.
 * Everything is positioned with logical properties, so Arabic mirrors the whole layout.
 */
/** `activation` and `commands` turn the list column into their panel; the map itself is the same map. */
export function LiveMap({ variant = 'map' }: { variant?: 'map' | 'activation' | 'commands' } = {}) {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const { vehicles, loading, reload } = useVehicles();
  const { filter, setFilter } = useVehicleFilter();
  const { groups } = useGroups(filter);
  // A group's switch writes the per-vehicle switches below, all of its rows at once; this list stays
  // for the feed's own filter and is not written by the list any more.
  const [offGroups] = useState<string[]>([]);
  // The per-vehicle switch: a vehicle unchecked in the list stays off the map. Everything starts
  // visible, the way the reference opens.
  const [hiddenVehicles, setHiddenVehicles] = useState<string[]>([]);
  const [groupDialog, setGroupDialog] = useState(false);
  // The search box narrows the list only; the filter panel decides which of the list and the map it touches.
  const [query, setQuery] = useState('');
  const listVehicles = useMemo(() => applyFilter(vehicles, { ...filter, q: query.trim() }, 'list'), [vehicles, filter, query]);
  const mapVehicles = useMemo(
    () => applyFilter(vehicles, filter, 'map')
      .filter((v) => !v.groupId || !offGroups.includes(v.groupId))
      .filter((v) => !hiddenVehicles.includes(v.id)),
    [vehicles, filter, offGroups, hiddenVehicles],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The name bubble belongs to a real tap on the marker's arrow. Selecting from the list, the
  // follow link or the locate button sets the selection and opens the cards without raising it.
  const [bubbleId, setBubbleId] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [canAdd, setCanAdd] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  // The vehicles panel's own ceiling, measured against the cards under it (see the effect below).
  const listRef = useRef<HTMLElement | null>(null);
  const [listMaxH, setListMaxH] = useState<number | null>(null);
  const [stripOpen, setStripOpen] = useState(true);
  // The operator's widget apps: the master switch hides the strip and its gear, and the default set
  // keeps the four the reference opens with. Kept across reloads, as the reference keeps them.
  const [widgets, setWidgets] = useState<WidgetsState>(WIDGETS_INITIAL);
  // The widget choices live on the user's profile, like the table's own settings; localStorage is the
  // fallback for a profile call that fails, so the map still opens the way he left it.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const saved = await api<WidgetsState>('/preferences/widgets');
        if (alive) setWidgets({ ...WIDGETS_INITIAL, ...saved });
      } catch {
        try {
          const raw = window.localStorage.getItem(WIDGETS_KEY);
          if (raw && alive) setWidgets({ ...WIDGETS_INITIAL, ...(JSON.parse(raw) as Partial<WidgetsState>) });
        } catch { /* first run */ }
      }
    })();
    return () => { alive = false; };
  }, []);
  const [widgetsOpen, setWidgetsOpen] = useState(false);
  const [stripPinned, setStripPinned] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  /** The vehicle whose device window is open, from a marker double-click. */
  /** The map bubble's three-dot menu: which vehicle, and where its button sits. */
  const [bubbleMenu, setBubbleMenu] = useState<{ id: string; top: number; right: number; bottom: number; left: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });
  const [layer, setLayer] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  // The rail's switches: cluster, vehicles, geofences, routes, POI, names, trail and traffic.
  const [tools, setTools] = useState<MapTools>(DEFAULT_MAP_TOOLS);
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
  const [fitSignal, setFitSignal] = useState(0);
  const [fences, setFences] = useState<Geofence[]>([]);
  const mapRef = useRef<L.Map | null>(null);
  const selected = vehicles.find((v) => v.id === selectedId) ?? null;
  // The bubble only ever sits on the vehicle that is selected, so a selection made another way
  // cannot leave it behind on the one it was raised for.
  const bubble = bubbleId === selectedId ? bubbleId : null;
  const following = vehicles.find((v) => v.id === followId) ?? null;
  const trail = useTrail(selected);

  useEffect(() => { api<Geofence[]>('/geofences').then(setFences).catch(() => undefined); }, []);

  // The vehicles list stops above the cards instead of guessing where they are. Both edges are read
  // from the layout: the panel's own top and the cards' own top, so a short window, a folded card
  // rail, a phone sheet or a pinned strip all leave the same 8px of air, and the list scrolls inside
  // whatever height is left. The cards are found by attribute because they are rendered beside this
  // panel, not inside it.
  useEffect(() => {
    const panel = listRef.current;
    if (!listOpen || !panel) { setListMaxH(null); return; }
    const measure = () => {
      const box = panel.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const strip = document.querySelector<HTMLElement>('[data-vehicle-strip]');
      const floor = strip ? strip.getBoundingClientRect().top : window.innerHeight - 12;
      setListMaxH(Math.max(128, Math.round(floor - box.top - 8)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    const strip = document.querySelector<HTMLElement>('[data-vehicle-strip]');
    if (strip) observer.observe(strip);
    // A strip that mounts later is picked up by the next run of this effect, which the selection and
    // the fold state each re-trigger; the window listener covers a resize in between.
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [listOpen, selectedId, stripOpen, stripPinned]);
  useEffect(() => { if (isPhone()) setListOpen(false); setCanAdd(tokenRole() === 'admin'); }, []);

  // "Follow" from the vehicles page arrives as ?follow=<id>.
  useEffect(() => {
    const id = params.get('follow');
    if (id) { setSelectedId(id); setFollowId(id); }
  }, [params]);

  /**
   * A row or a marker selects the vehicle; choosing it again closes the card.
   * `from` says which control asked: only the marker's own tap raises the name bubble.
   */
  function select(id: string, from: 'marker' | 'cluster' | 'list' = 'list') {
    const closing = selectedId === id;
    setSelectedId((prev) => (prev === id ? null : id));
    setBubbleId(from === 'marker' && !closing ? id : null);
    setStripOpen(true); // a new selection brings the cards back if they were folded away
    // Picking a vehicle is the same act as following it, as the reference does: one click on the car
    // in the list or on the map starts the tracking, and the right-click menu's follow is no longer
    // the only way in. Choosing a vehicle that is already open lets go of it.
    setFollowId(closing ? null : id);
    if (isPhone()) setListOpen(false); // the detail card takes the bottom of a phone screen
  }
  const editing = editingId ? vehicles.find((v) => v.id === editingId) ?? null : null;
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  }

  return (
    <div className="relative h-full overflow-hidden">
      <MapView vehicles={mapVehicles} selectedId={selectedId} bubbleId={bubble} onSelect={select}
        onMenu={(id, rect) => setBubbleMenu({ id, ...rect })}
        onMapClick={() => { setBubbleId(null); setSelectedId(null); }} layer={layer}
        onReady={(m) => { mapRef.current = m; }} fitSignal={fitSignal} fences={fences} trail={trail} trailColor={selected?.trailColor} followId={followId} tools={tools} />

      {/* The screen's top corner, in the reference's own order: full screen beside the language and
          the light/dark switch, on the page's inline-end edge. */}
      <div className="absolute end-[60px] top-3 z-[1000] flex items-center gap-2">
        <button type="button" onClick={fullscreen} data-app-fullscreen title={t.map.fullscreen} aria-label={t.map.fullscreen}
          className={MAP_TOOL_BUTTON}>
          <FullscreenIcon className="size-4" />
        </button>
        <ThemeToggle className={MAP_TOOL_BUTTON} />
        <LanguageSwitcher variant="pill" />
      </div>

      {/* Tool rail on the inline-end edge of the map. */}
      <MapRail tools={tools}
        onToggle={(key) => setTools((s) => {
          const next = { ...s, [key]: !s[key] };
          // The bubble switch decides the bubbles: off takes every one of them away, the tapped
          // one included, so a tap on the rail closes what it opened.
          if (key === 'names' && !next.names) setBubbleId(null);
          return next;
        })}
        onFit={() => setFitSignal((n) => n + 1)}
        onZoomIn={() => mapRef.current?.zoomIn()} onZoomOut={() => mapRef.current?.zoomOut()}
        onFullscreen={fullscreen} layer={layer} onLayer={setLayer} />

      {variant === 'commands' ? (
        // «إرسال الأوامر» takes the same column, and the map keeps its place under it.
        <aside data-testid="commands-aside" className="absolute start-3 md:start-[calc(0.75rem+var(--nav-extra))] top-3 z-[1000] flex w-[340px] max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-[12px] bg-shell shadow-2xl ring-1 ring-line md:h-[calc(100dvh-1.5rem)] max-md:inset-x-0 max-md:top-0 max-md:bottom-auto max-md:h-auto max-md:max-h-[calc(100dvh-4.5rem)] max-md:w-auto max-md:rounded-b-2xl">
          <CommandsPanel />
        </aside>
      ) : variant === 'activation' ? (
        // The column itself: the map keeps its place and the list is not drawn at all, so nothing sits
        // half covered behind the panel and the back button brings the list back as it was.
        <aside className="absolute start-3 md:start-[calc(0.75rem+var(--nav-extra))] top-3 z-[1000] flex w-[304px] max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-[12px] bg-shell shadow-2xl ring-1 ring-line max-md:inset-x-0 max-md:top-0 max-md:bottom-auto max-md:h-auto max-md:max-h-[calc(100dvh-4.5rem)] max-md:w-auto max-md:rounded-b-2xl">
          <ActivationPanel />
        </aside>
      ) : listOpen ? (
        <aside ref={listRef} style={listMaxH === null ? undefined : { maxHeight: listMaxH }} className={`absolute start-3 md:start-[calc(0.75rem+var(--nav-extra))] top-3 z-[1000] flex w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-2xl ring-1 ring-line max-md:inset-x-0 max-md:top-0 max-md:bottom-auto max-md:h-auto max-md:max-h-[calc(100dvh-1rem)] max-md:w-auto max-md:rounded-b-2xl ${
          stripOpen && stripPinned && selected ? 'max-h-[calc(100dvh-14.75rem)]' : 'max-h-[calc(100dvh-1.5rem)]'}`}>
          <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-3">
            <button onClick={() => setListOpen(false)} title={t.map.hideList} aria-label={t.map.hideList}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
            </button>
            <h2 className="flex items-center gap-1.5 text-[15px] font-medium text-ink">
              <CarIcon className="size-4 text-brand" />{t.list.title}
            </h2>
            <div className="relative ms-auto">
              <button ref={menuBtn} onClick={() => {
                const r = menuBtn.current?.getBoundingClientRect();
                // The button's own box is invisible, so the menu lines up on the glyph's edge.
                if (r) setMenuPos({ top: r.bottom + 5, left: r.left + 8 });
                setMenuOpen((o) => !o);
              }} title={t.list.options} aria-label={t.list.options} aria-expanded={menuOpen}
                className="grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
                <KebabIcon className="size-4" />
              </button>
              {menuOpen && (
                // Fixed, so the panel's rounded overflow can never clip it; it hangs under the
                // button with its own edge on the button's edge and opens inward.
                <div className="fixed z-[3000] flex w-[160px] flex-col rounded-[10px] bg-shell p-1 shadow-[rgba(60,66,87,0.2)_0_15px_35px,rgba(0,0,0,0.08)_0_5px_15px] ring-1 ring-line"
                  style={{ top: menuPos.top, left: menuPos.left }}>
                  <Link href="/vehicles/groups" onClick={() => setMenuOpen(false)}
                    className="flex h-[34px] items-center rounded-lg px-2 text-start text-[12px] text-ink hover:bg-shell-2">{t.list.groupsItem}</Link>
                  {/* The way back in: with the widget apps switched off nothing widget-shaped is drawn on
                      the map, so the dialog has to be reachable from the menu, as the reference's route is. */}
                  <button type="button" onClick={() => { setMenuOpen(false); setWidgetsOpen(true); }}
                    className="flex h-[34px] items-center rounded-lg px-2 text-start text-[12px] text-ink hover:bg-shell-2">{t.widgets.apps}</button>
                </div>
              )}
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <VehicleListPanel vehicles={listVehicles} total={vehicles.length} groups={groups} filter={filter} onFilter={setFilter}
              query={query} onQuery={setQuery} selectedId={selectedId} onSelect={select} loading={loading}
              onAdd={canAdd ? () => setAddOpen(true) : undefined}
              onFollow={(id) => { setSelectedId(id); setFollowId(id); }}
              onEdit={(id) => setEditingId(id)}
              onToggleGroupMap={(ids, visible) => setHiddenVehicles((h) => (visible
                ? h.filter((x) => !ids.includes(x))
                : [...new Set([...h, ...ids])]))}
              hiddenVehicles={hiddenVehicles}
              onToggleVehicle={(id) => setHiddenVehicles((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))}
              onAddGroup={() => setGroupDialog(true)} />
          </div>
        </aside>
      ) : (
        <button onClick={() => setListOpen(true)} title={t.map.showList} aria-label={t.map.showList}
          className="absolute start-3 md:start-[calc(0.75rem+var(--nav-extra))] top-3 z-[1000] flex h-10 items-center gap-1.5 rounded-xl bg-shell px-2.5 text-brand shadow-xl ring-1 ring-line transition hover:bg-shell-2">
          {/* The arrow turns around when the panel is folded away. */}
          <ChevronIcon className="size-4 rtl:rotate-180" />
          <CarIcon className="size-5" />
        </button>
      )}

      {following && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-[1000] flex justify-center">
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl bg-shell px-3 py-2 text-[12.5px] font-semibold text-ink shadow-xl ring-1 ring-line">
            <CarIcon className="size-4 shrink-0 text-brand" />
            <span className="truncate">{t.follow.on(following.name)}</span>
            <button onClick={() => setFollowId(null)} className="shrink-0 rounded-lg px-2 py-1 text-[11.5px] font-medium text-ink-dim transition hover:bg-shell-2 hover:text-ink">{t.follow.stop}</button>
          </div>
        </div>
      )}

      <GroupDialog open={groupDialog} group={null}
        devices={vehicles.map((v) => ({ id: v.id, name: v.name, groupId: v.groupId ?? null }))}
        groups={groups} onClose={() => setGroupDialog(false)} onSaved={() => { setGroupDialog(false); reload(); }} />
      <VehicleDialog open={addOpen || !!editingId} vehicle={editing} onClose={() => { setAddOpen(false); setEditingId(null); }}
        onSaved={async (v) => { await reload(); setSelectedId(v.id); }} />

      {bubbleMenu && (() => {
        const menuVehicle = vehicles.find((v) => v.id === bubbleMenu.id);
        if (!menuVehicle) return null;
        const width = 196;
        const left = Math.max(8, Math.min(bubbleMenu.right - width, window.innerWidth - width - 8));
        const items = vehicleMenuItems(menuVehicle, t, {
          onEdit: (id) => { setBubbleMenu(null); setEditingId(id); },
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


      {selected && stripOpen && widgets.enabled && (
        <ObjectWidgets vehicle={selected} pinned={stripPinned} panelOpen={listOpen}
          onTogglePin={() => setStripPinned((p) => !p)}
          onCollapse={() => setStripOpen(false)}
          onLocate={() => setFollowId(selected.id)}
          onOpenWidgets={() => setWidgetsOpen(true)}
          isDefault={widgets.isDefault} picked={widgets.picked} />
      )}
      <WidgetsDialog open={widgetsOpen} value={widgets}
        onSave={(next) => {
          setWidgets(next);
          try { window.localStorage.setItem(WIDGETS_KEY, JSON.stringify(next)); } catch { /* nothing to do */ }
          // What the server stores is what the strip draws, so the screen takes its answer, not the draft.
          api<WidgetsState>('/preferences/widgets', { method: 'PUT', body: JSON.stringify(next) })
            .then((saved) => setWidgets({ ...WIDGETS_INITIAL, ...saved }))
            .catch(() => {});
          setWidgetsOpen(false);
        }}
        onClose={() => setWidgetsOpen(false)} />
      {selected && !stripOpen && widgets.enabled && (
        <button onClick={() => setStripOpen(true)} title={t.widgets.show} aria-label={t.widgets.show}
          className="absolute bottom-3 end-16 z-[1100] grid size-11 place-items-center rounded-full bg-shell text-brand shadow-2xl ring-1 ring-line transition hover:bg-shell-2">
          <WidgetsIcon className="size-5" />
        </button>
      )}
    </div>
  );
}
