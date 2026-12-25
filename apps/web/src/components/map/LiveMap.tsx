'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { useVehicleFilter } from '@/lib/use-vehicle-filter';
import { useGroups } from '@/lib/use-groups';
import { VehicleDialog } from '../vehicles/VehicleDialog';
import { ObjectWidgets } from '../vehicles/ObjectWidgets';
import { WidgetsDialog, WIDGETS_INITIAL, WidgetsState } from '../vehicles/WidgetsDialog';
import { VehicleListPanel } from '../vehicles/list/VehicleListPanel';
import { ActivationPanel } from '../devices/ActivationPanel';
import { GroupDialog } from '../vehicles/groups/GroupDialog';
import { applyFilter } from '../vehicles/filter/vehicleFilter';
import { CarIcon, ChevronIcon, KebabIcon, WidgetsIcon } from '../ui/icons';
import { useMapSurface } from './MapSurface';

/** Where the widgets are kept between visits. */
const WIDGETS_KEY = 'awcit.widgets';

const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

/**
 * The vehicles screen: the shell's map is already there, and this draws the panel that floats beside
 * the sidebar and the selected vehicle's cards along the foot. The map itself - the tiles, the cars,
 * the clusters, the tool rail - belongs to the shell, so opening alerts or tasks and coming back
 * finds the same map in the same place.
 *
 * `activation` turns the list column into the activation panel; the map under it is the same map.
 */
export function LiveMap({ variant = 'map' }: { variant?: 'map' | 'activation' } = {}) {
  const t = useT();
  const params = useSearchParams();
  const { vehicles, loading, reload, filter, setFilter, selectedId, select, hiddenVehicles, toggleVehicle, setGroupVisible, editingVehicleId, setEditingVehicleId } = useMapSurface();
  const { groups } = useGroups(filter);
  // The search box narrows the list only; the filter panel decides which of the list and the map it touches.
  const [query, setQuery] = useState('');
  const listVehicles = useMemo(() => applyFilter(vehicles, { ...filter, q: query.trim() }, 'list'), [vehicles, filter, query]);
  const [groupDialog, setGroupDialog] = useState(false);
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
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });

  const selected = vehicles.find((v) => v.id === selectedId) ?? null;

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

  /** A row or a marker selects the vehicle; choosing it again closes the card. */
  function selectFromList(id: string, from: 'marker' | 'cluster' | 'list' = 'list') {
    select(id, from);
    setStripOpen(true); // a new selection brings the cards back if they were folded away
    if (isPhone()) setListOpen(false); // the detail card takes the bottom of a phone screen
  }

  // "Follow" from the vehicles page arrives as ?follow=<id>; the shell's map already read it. The
  // row's follow link only has to select it here, so the cards come with it.
  useEffect(() => {
    const id = params.get('follow');
    if (id) setStripOpen(true);
  }, [params]);

  const editing = editingVehicleId ? vehicles.find((v) => v.id === editingVehicleId) ?? null : null;

  return (
    <div className="relative h-full overflow-hidden">
      {variant === 'activation' ? (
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
              query={query} onQuery={setQuery} selectedId={selectedId} onSelect={selectFromList} loading={loading}
              onAdd={canAdd ? () => setAddOpen(true) : undefined}
              onFollow={(id) => { select(id); setStripOpen(true); }}
              onEdit={(id) => setEditingVehicleId(id)}
              onToggleGroupMap={(ids, visible) => setGroupVisible(ids, visible)}
              hiddenVehicles={hiddenVehicles}
              onToggleVehicle={toggleVehicle}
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

      <GroupDialog open={groupDialog} group={null}
        devices={vehicles.map((v) => ({ id: v.id, name: v.name, groupId: v.groupId ?? null }))}
        groups={groups} onClose={() => setGroupDialog(false)} onSaved={() => { setGroupDialog(false); reload(); }} />
      <VehicleDialog open={addOpen || !!editingVehicleId} vehicle={editing} onClose={() => { setAddOpen(false); setEditingVehicleId(null); }}
        onSaved={async (v) => { await reload(); select(v.id); }} />

      {/* A panel takes the screen: the card strip belongs to the map alone, so it is not drawn
          under the activation panel and comes back with the map when the panel closes. */}
      {variant !== 'activation' && selected && stripOpen && widgets.enabled && (
        <ObjectWidgets vehicle={selected} pinned={stripPinned} panelOpen={listOpen}
          onTogglePin={() => setStripPinned((p) => !p)}
          onCollapse={() => setStripOpen(false)}
          onLocate={() => select(selected.id)}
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
      {variant !== 'activation' && selected && !stripOpen && widgets.enabled && (
        <button onClick={() => setStripOpen(true)} title={t.widgets.show} aria-label={t.widgets.show}
          className="absolute bottom-3 end-16 z-[1100] grid size-11 place-items-center rounded-full bg-shell text-brand shadow-2xl ring-1 ring-line transition hover:bg-shell-2">
          <WidgetsIcon className="size-5" />
        </button>
      )}
    </div>
  );
}
