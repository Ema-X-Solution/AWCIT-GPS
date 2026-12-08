'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type L from 'leaflet';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useTrail } from '@/lib/use-trail';
import { useVehicles } from '@/lib/use-vehicles';
import { useT } from '@/lib/i18n';
import { Geofence } from '@/lib/types';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { ThemeToggle } from '../ui/ThemeToggle';
import { VehicleDialog } from '../vehicles/VehicleDialog';
import { ObjectWidgets } from '../vehicles/ObjectWidgets';
import { VehicleListPanel } from '../vehicles/list/VehicleListPanel';
import { GroupDialog } from '../vehicles/groups/GroupDialog';
import { applyFilter } from '../vehicles/filter/vehicleFilter';
import { useVehicleFilter } from '@/lib/use-vehicle-filter';
import { useGroups } from '@/lib/use-groups';
import { CarIcon, ChevronIcon, FenceIcon, FitIcon, FullscreenIcon, KebabIcon, ListIcon, MinusIcon, PlusIcon, RoadIcon, WidgetsIcon } from '../ui/icons';
import { LayerToggle, MAP_RAIL_BUTTON, MAP_RAIL_BUTTON_ON, MAP_TOOL_BUTTON } from './LayerToggle';
import { DEFAULT_MAP_LAYER, MapLayer } from './layers';

// Leaflet touches `window`, so it only loads in the browser.
const MapView = dynamic(() => import('./MapView'), { ssr: false });

const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

/**
 * The vehicles screen: the map fills the area, the vehicle panel floats beside the sidebar,
 * the tools sit on the inline-end edge and the selected vehicle's cards at the bottom.
 * Everything is positioned with logical properties, so Arabic mirrors the whole layout.
 */
export function LiveMap() {
  const t = useT();
  const params = useSearchParams();
  const { vehicles, loading, reload } = useVehicles();
  const { filter, setFilter } = useVehicleFilter();
  const { groups } = useGroups(filter);
  // The group switches: a group turned off keeps its vehicles off the map, nothing else changes.
  const [offGroups, setOffGroups] = useState<string[]>([]);
  const [groupDialog, setGroupDialog] = useState(false);
  // The search box narrows the list only; the filter panel decides which of the list and the map it touches.
  const [query, setQuery] = useState('');
  const listVehicles = useMemo(() => applyFilter(vehicles, { ...filter, q: query.trim() }, 'list'), [vehicles, filter, query]);
  const mapVehicles = useMemo(
    () => applyFilter(vehicles, filter, 'map').filter((v) => !v.groupId || !offGroups.includes(v.groupId)),
    [vehicles, filter, offGroups],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [canAdd, setCanAdd] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [stripOpen, setStripOpen] = useState(true);
  const [stripPinned, setStripPinned] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });
  const [layer, setLayer] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const [fitSignal, setFitSignal] = useState(0);
  // The rail's switches, on the states the platform's rail opens with.
  const [clusterOn, setClusterOn] = useState(true);
  const [objectsOn, setObjectsOn] = useState(true);
  const [fencesOn, setFencesOn] = useState(false);
  const [namesOn, setNamesOn] = useState(true);
  const [trailOn, setTrailOn] = useState(false);
  const [fences, setFences] = useState<Geofence[]>([]);
  const mapRef = useRef<L.Map | null>(null);
  const selected = vehicles.find((v) => v.id === selectedId) ?? null;
  const following = vehicles.find((v) => v.id === followId) ?? null;
  const trail = useTrail(selected);

  useEffect(() => { api<Geofence[]>('/geofences').then(setFences).catch(() => undefined); }, []);
  useEffect(() => { if (isPhone()) setListOpen(false); setCanAdd(tokenRole() === 'admin'); }, []);

  // "Follow" from the vehicles page arrives as ?follow=<id>.
  useEffect(() => {
    const id = params.get('follow');
    if (id) { setSelectedId(id); setFollowId(id); }
  }, [params]);

  /** A row or a marker selects the vehicle; choosing it again closes the card. */
  function select(id: string) {
    setSelectedId((prev) => (prev === id ? null : id));
    setStripOpen(true); // a new selection brings the cards back if they were folded away
    setFollowId((f) => (f && f !== id ? null : f)); // picking another vehicle lets go of the followed one
    if (isPhone()) setListOpen(false); // the detail card takes the bottom of a phone screen
  }
  const editing = editingId ? vehicles.find((v) => v.id === editingId) ?? null : null;
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  }

  return (
    <div className="relative h-full overflow-hidden">
      <MapView vehicles={mapVehicles} selectedId={selectedId} onSelect={select} layer={layer}
        onReady={(m) => { mapRef.current = m; }} fitSignal={fitSignal} fences={fences} trail={trail} followId={followId}
        showObjects={objectsOn} showCluster={clusterOn} showFences={fencesOn} showNames={namesOn} showTrail={trailOn} />

      {/* Inline-end corner: the theme, the language and the base map, as the platform has it. */}
      <div className="absolute end-3 top-3 z-[1000] flex items-center gap-2">
        <ThemeToggle className={MAP_TOOL_BUTTON} />
        <LanguageSwitcher variant="pill" />
      </div>

      {/* Tool rail on the inline-end edge of the map, in the platform's own order. */}
      <div className="absolute end-3 top-1/2 z-[1000] flex -translate-y-1/2 flex-col gap-2">
        <button className={MAP_RAIL_BUTTON} title={t.map.fullscreen} aria-label={t.map.fullscreen} onClick={fullscreen}>
          <FullscreenIcon className="size-3.5" />
        </button>
        <LayerToggle rail layer={layer} onChange={setLayer} />
        <button className={clusterOn ? MAP_RAIL_BUTTON_ON : MAP_RAIL_BUTTON} aria-pressed={clusterOn}
          title={t.map.cluster} aria-label={t.map.cluster} onClick={() => setClusterOn((v) => !v)}>
          <span aria-hidden className="size-3.5 rounded-full border-[2.5px] border-current" />
        </button>
        <button className={MAP_RAIL_BUTTON} title={t.map.fitAll} aria-label={t.map.fitAll} onClick={() => setFitSignal((n) => n + 1)}>
          <FitIcon className="size-3.5" />
        </button>
        <button className={objectsOn ? MAP_RAIL_BUTTON_ON : MAP_RAIL_BUTTON} aria-pressed={objectsOn}
          title={t.map.objects} aria-label={t.map.objects} onClick={() => setObjectsOn((v) => !v)}>
          <CarIcon className="size-3.5" />
        </button>
        <button className={fencesOn ? MAP_RAIL_BUTTON_ON : MAP_RAIL_BUTTON} aria-pressed={fencesOn}
          title={t.map.geofences} aria-label={t.map.geofences} onClick={() => setFencesOn((v) => !v)}>
          <FenceIcon className="size-3.5" />
        </button>
        <button className={namesOn ? MAP_RAIL_BUTTON_ON : MAP_RAIL_BUTTON} aria-pressed={namesOn}
          title={t.map.names} aria-label={t.map.names} onClick={() => setNamesOn((v) => !v)}>
          <ListIcon className="size-3.5" />
        </button>
        <button className={trailOn ? MAP_RAIL_BUTTON_ON : MAP_RAIL_BUTTON} aria-pressed={trailOn}
          title={t.map.trail} aria-label={t.map.trail} onClick={() => setTrailOn((v) => !v)}>
          <RoadIcon className="size-3.5" />
        </button>
        <button className={MAP_RAIL_BUTTON} title={t.map.zoomIn} aria-label={t.map.zoomIn} onClick={() => mapRef.current?.zoomIn()}>
          <PlusIcon className="size-3.5" />
        </button>
        <button className={MAP_RAIL_BUTTON} title={t.map.zoomOut} aria-label={t.map.zoomOut} onClick={() => mapRef.current?.zoomOut()}>
          <MinusIcon className="size-3.5" />
        </button>
      </div>

      {listOpen ? (
        <aside className={`absolute start-3 top-3 z-[1000] flex w-[335px] flex-col overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line max-md:inset-x-0 max-md:top-0 max-md:bottom-auto max-md:h-auto max-md:max-h-[calc(100dvh-1rem)] max-md:w-auto max-md:rounded-b-2xl ${
          stripOpen && stripPinned && selected ? 'bottom-[13.25rem] max-md:bottom-auto' : 'bottom-3 max-md:bottom-auto'}`}>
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
                </div>
              )}
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <VehicleListPanel vehicles={listVehicles} total={vehicles.length} groups={groups} filter={filter} onFilter={setFilter}
              query={query} onQuery={setQuery} selectedId={selectedId} onSelect={select} loading={loading}
              onAdd={canAdd ? () => setAddOpen(true) : undefined}
              onFollow={(id) => { setSelectedId(id); setFollowId(id); }}
              onEdit={(id) => setEditingId(id)}
              offGroups={offGroups}
              onToggleGroupMap={(id) => setOffGroups((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]))}
              onAddGroup={() => setGroupDialog(true)} />
          </div>
        </aside>
      ) : (
        <button onClick={() => setListOpen(true)} title={t.map.showList} aria-label={t.map.showList}
          className="absolute start-3 top-3 z-[1000] flex h-10 items-center gap-1.5 rounded-xl bg-shell px-2.5 text-brand shadow-xl ring-1 ring-line transition hover:bg-shell-2">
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

      {selected && stripOpen && (
        <ObjectWidgets vehicle={selected} pinned={stripPinned} panelOpen={listOpen}
          onTogglePin={() => setStripPinned((p) => !p)}
          onCollapse={() => setStripOpen(false)}
          onLocate={() => setFollowId(selected.id)} />
      )}
      {selected && !stripOpen && (
        <button onClick={() => setStripOpen(true)} title={t.widgets.show} aria-label={t.widgets.show}
          className="absolute bottom-3 end-16 z-[1100] grid size-11 place-items-center rounded-full bg-shell text-brand shadow-2xl ring-1 ring-line transition hover:bg-shell-2">
          <WidgetsIcon className="size-5" />
        </button>
      )}
    </div>
  );
}
