'use client';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import type { Landmark, Road } from '@/lib/types';
import {
  EMPTY_LANDMARK, EMPTY_ROAD, ICONS_PER_PAGE, LANDMARK_ICONS, canSaveLandmark, canSaveRoad,
  landmarkBody, landmarkDraft, roadBody, roadDraft,
  type LandmarkDraft, type Point, type RoadDraft,
} from '@/lib/maplayers';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/geofences/ConfirmDialog';
import { EyeIcon, EyeOffIcon, PlusIcon, SearchIcon, RoadIcon, PoiIcon, CloseIcon } from '@/components/ui/icons';
import { LandmarkGlyph } from './LandmarkGlyph';

const MapLayersMap = dynamic(() => import('./MapLayersMap'), { ssr: false });

export interface MapGroup { id: string; name: string; kind: string }

type Kind = 'landmark' | 'road';
type FormState = { mode: 'create' | 'edit'; id?: string } | null;

/**
 * The landmarks screen and the roads screen: the map fills the screen, the layer's panel floats over
 * it with the search and the +, the form opens inside that panel, and the drawn item lands on the map.
 */
export function MapLayersPage({ kind }: { kind: Kind }) {
  const t = useT();
  const m = t.maplayers;
  const isLandmark = kind === 'landmark';
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [roads, setRoads] = useState<Road[]>([]);
  const [groups, setGroups] = useState<MapGroup[]>([]);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<FormState>(null);
  const [landmark, setLandmark] = useState<LandmarkDraft>(EMPTY_LANDMARK);
  const [road, setRoad] = useState<RoadDraft>(EMPTY_ROAD);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOnMap, setShowOnMap] = useState(true);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [iconPage, setIconPage] = useState(0);
  const iconPageCount = Math.ceil(LANDMARK_ICONS.length / ICONS_PER_PAGE);
  const swatch = /^#[0-9a-fA-F]{6}$/.test(road.color) ? road.color : '#1938ff';

  const load = useCallback(async () => {
    const [pins, lines] = await Promise.all([
      api<Landmark[]>('/landmarks').catch(() => [] as Landmark[]),
      api<Road[]>('/roads').catch(() => [] as Road[]),
    ]);
    setLandmarks(pins);
    setRoads(lines);
  }, []);
  const loadGroups = useCallback(async () => setGroups(await api<MapGroup[]>('/map-groups').catch(() => [] as MapGroup[])), []);

  useEffect(() => { void load(); void loadGroups(); }, [load, loadGroups]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const rows = useMemo(() => {
    const needle = query.trim();
    if (isLandmark) return landmarks.filter((x) => !needle || x.name.includes(needle));
    return roads.filter((x) => !needle || x.name.includes(needle));
  }, [isLandmark, landmarks, roads, query]);

  const myGroups = useMemo(() => groups.filter((g) => g.kind === kind), [groups, kind]);

  const openCreate = () => {
    setError('');
    setIconPage(0);
    if (isLandmark) setLandmark({ ...EMPTY_LANDMARK }); else setRoad({ ...EMPTY_ROAD });
    setForm({ mode: 'create' });
  };
  const openEdit = (id: string) => {
    setError('');
    if (isLandmark) {
      const row = landmarks.find((x) => x.id === id);
      if (!row) return;
      setLandmark(landmarkDraft(row));
    } else {
      const row = roads.find((x) => x.id === id);
      if (!row) return;
      setRoad(roadDraft(row));
    }
    setSelectedId(id);
    setForm({ mode: 'edit', id });
  };
  const closeForm = () => { setForm(null); setError(''); };

  /** A map click: the landmark's point, or the next corner of the road being drawn. */
  const pick = (p: Point) => {
    if (!form) return;
    if (isLandmark) setLandmark((d) => ({ ...d, lat: p.lat, lon: p.lon }));
    else setRoad((d) => ({ ...d, points: [...d.points, p] }));
  };

  async function save() {
    if (!form) return;
    setSaving(true); setError('');
    try {
      if (isLandmark) {
        const body = JSON.stringify(landmarkBody(landmark));
        if (form.mode === 'edit' && form.id) await api(`/landmarks/${form.id}`, { method: 'PATCH', body });
        else await api('/landmarks', { method: 'POST', body });
      } else {
        const body = JSON.stringify(roadBody(road));
        if (form.mode === 'edit' && form.id) await api(`/roads/${form.id}`, { method: 'PATCH', body });
        else await api('/roads', { method: 'POST', body });
      }
      await load();
      setToast(m.saved);
      closeForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    await api(isLandmark ? `/landmarks/${id}` : `/roads/${id}`, { method: 'DELETE' }).catch(() => undefined);
    setConfirm(null);
    if (form?.id === id) closeForm();
    if (selectedId === id) setSelectedId(null);
    await load();
    setToast(m.deleted);
  }

  async function addGroup() {
    const name = groupName.trim();
    if (!name) return;
    const created = await api<MapGroup>('/map-groups', { method: 'POST', body: JSON.stringify({ name, kind }) }).catch(() => null);
    setGroupName('');
    setGroupOpen(false);
    if (!created) return;
    await loadGroups();
    if (isLandmark) setLandmark((d) => ({ ...d, groupId: created.id }));
    else setRoad((d) => ({ ...d, groupId: created.id }));
  }

  const menuFor = (id: string): MenuAction[] => [
    { key: 'edit', label: m.edit, icon: 'edit', onSelect: () => openEdit(id) },
    { key: 'delete', label: m.remove, onSelect: () => setConfirm(id) },
  ];

  const canSave = form?.mode === 'edit' || form?.mode === 'create'
    ? (isLandmark ? canSaveLandmark(landmark) : canSaveRoad(road))
    : false;

  const header = (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3">
      {isLandmark ? <PoiIcon className="size-4 shrink-0 text-brand" /> : <RoadIcon className="size-4 shrink-0 text-brand" />}
      <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{isLandmark ? m.landmarks : m.roads}</h1>
      <button type="button" role="switch" aria-checked={showOnMap} onClick={() => setShowOnMap((v) => !v)}
        title={m.showOnMap} aria-label={m.showOnMap}
        className={`grid size-8 shrink-0 place-items-center rounded-[8px] transition hover:bg-shell-2 ${showOnMap ? 'text-brand' : 'text-ink-dim'}`}>
        {showOnMap ? <EyeIcon className="size-[18px]" /> : <EyeOffIcon className="size-[18px]" />}
      </button>
    </div>
  );

  const searchRow = (
    <div className="flex h-[58px] shrink-0 items-center gap-2 px-2 py-3">
      <div className="relative h-[34px] min-w-0 flex-1 overflow-hidden rounded-[20px] bg-[#F3F5F7]">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={m.search} aria-label={m.search}
          className="h-full w-full border-0 bg-[#F3F5F7] ps-[36px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-[#C5CAD3]" />
        <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
      </div>
      {!form && (
        <button type="button" onClick={openCreate} aria-label={isLandmark ? m.addLandmark : m.addRoad}
          title={isLandmark ? m.addLandmark : m.addRoad}
          className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-[14px]" />
        </button>
      )}
    </div>
  );

  const groupSelect = (value: string | null, onPick: (id: string | null) => void) => (
    <div>
      <span className="mb-1 block text-[12px] font-medium text-ink">{m.group}</span>
      <div className="flex items-center gap-1.5">
        <select value={value ?? ''} onChange={(e) => onPick(e.target.value || null)} aria-label={m.group}
          className="h-[34px] min-w-0 flex-1 rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none">
          <option value="">{m.chooseGroup}</option>
          {myGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button type="button" onClick={() => setGroupOpen(true)} aria-label={m.addGroup} title={m.addGroup}
          className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-[13px]" />
        </button>
      </div>
    </div>
  );

  const formBody = form && (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-center text-[12.5px] font-bold text-ink">
          {isLandmark ? (form.mode === 'edit' ? m.editLandmark : m.addLandmark) : (form.mode === 'edit' ? m.editRoad : m.addRoad)}
        </span>
        <button type="button" onClick={closeForm} aria-label={m.cancel} title={m.cancel}
          className="grid size-7 shrink-0 place-items-center rounded-[6px] text-[#6B7485] transition hover:bg-shell-2">
          <CloseIcon className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink">{m.name}</span>
          <input value={isLandmark ? landmark.name : road.name}
            onChange={(e) => (isLandmark ? setLandmark((d) => ({ ...d, name: e.target.value })) : setRoad((d) => ({ ...d, name: e.target.value })))}
            placeholder={m.namePlaceholder}
            className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none placeholder:text-[#C5CAD3]" />
        </label>

        {isLandmark ? (
          <>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink">{m.description}</span>
              <textarea value={landmark.description} onChange={(e) => setLandmark((d) => ({ ...d, description: e.target.value }))}
                placeholder={m.descriptionPlaceholder} rows={3}
                className="w-full rounded-[8px] border border-line bg-shell px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-[#C5CAD3]" />
            </label>
            {groupSelect(landmark.groupId, (id) => setLandmark((d) => ({ ...d, groupId: id })))}
            <div>
              <span className="mb-1 block text-[12px] font-medium text-ink">{m.icon}</span>
              <div className="grid grid-cols-4 justify-items-center gap-2 rounded-[10px] border border-line p-2">
                {LANDMARK_ICONS.slice(iconPage * ICONS_PER_PAGE, (iconPage + 1) * ICONS_PER_PAGE).map((key) => (
                  <button key={key} type="button" onClick={() => setLandmark((d) => ({ ...d, icon: key }))}
                    aria-label={key} title={key} aria-pressed={landmark.icon === key}
                    className={`grid size-[42px] place-items-center rounded-full border transition ${landmark.icon === key ? 'border-2 border-brand bg-brand-soft text-brand' : 'border-line text-[#6B7485] hover:bg-shell-2'}`}>
                    <LandmarkGlyph name={key} className="size-[20px]" />
                  </button>
                ))}
              </div>
              {/* The pager under the grid, laid out like the platform's own icon picker. */}
              <div dir="ltr" className="mt-1.5 flex items-center justify-center gap-1 text-[11.5px] text-[#6B7485]">
                <button type="button" onClick={() => setIconPage((p) => Math.max(0, p - 1))} disabled={iconPage === 0}
                  aria-label="prev" className="grid size-6 place-items-center rounded-[6px] hover:bg-shell-2 disabled:opacity-40">{'‹'}</button>
                {Array.from({ length: iconPageCount }, (_, i) => (
                  <button key={i} type="button" onClick={() => setIconPage(i)} aria-pressed={iconPage === i} aria-label={`page-${i + 1}`}
                    className={`grid size-6 place-items-center rounded-[6px] text-[11.5px] ${iconPage === i ? 'bg-brand font-bold text-white' : 'hover:bg-shell-2'}`}>{i + 1}</button>
                ))}
                <button type="button" onClick={() => setIconPage((p) => Math.min(iconPageCount - 1, p + 1))} disabled={iconPage >= iconPageCount - 1}
                  aria-label="next" className="grid size-6 place-items-center rounded-[6px] hover:bg-shell-2 disabled:opacity-40">{'›'}</button>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#6B7485]">
                <span>{m.perPage(ICONS_PER_PAGE)}</span>
                <label className="flex items-center gap-1">
                  <span>{m.jumpToPage}</span>
                  <input type="number" min={1} max={iconPageCount} value={iconPage + 1} aria-label="jump"
                    onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 1 && v <= iconPageCount) setIconPage(v - 1); }}
                    className="h-6 w-12 rounded-[6px] border border-line bg-shell px-1 text-center text-[11px] text-ink" />
                </label>
              </div>
            </div>
            {landmark.lat == null && (
              <p className="rounded-[8px] bg-[#F3F5F7] px-2 py-1.5 text-[11.5px] text-[#6B7485]">{m.pickPoint}</p>
            )}
          </>
        ) : (
          <>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink">{m.color}</span>
              <div className="flex h-[34px] items-center gap-2 rounded-[8px] border border-line bg-shell px-2" dir="ltr">
                <input value={road.color} onChange={(e) => setRoad((d) => ({ ...d, color: e.target.value }))}
                  aria-label={m.color} className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none" />
                <label className="relative grid size-[22px] shrink-0 cursor-pointer place-items-center rounded-full border border-line"
                  style={{ background: swatch }}>
                  <input type="color" value={swatch} onChange={(e) => setRoad((d) => ({ ...d, color: e.target.value }))}
                    aria-label={m.colorSwatch} className="absolute inset-0 cursor-pointer opacity-0" />
                </label>
              </div>
            </label>
            {groupSelect(road.groupId, (id) => setRoad((d) => ({ ...d, groupId: id })))}
            <div className="rounded-[8px] bg-[#F3F5F7] px-2 py-1.5">
              <p className="text-[11.5px] text-[#6B7485]">{road.points.length === 0 ? m.pickLine : m.points(road.points.length)}</p>
              {road.points.length > 0 && (
                <button type="button" onClick={() => setRoad((d) => ({ ...d, points: d.points.slice(0, -1) }))}
                  className="mt-1 text-[11.5px] font-bold text-brand-ink underline">{m.undoPoint}</button>
              )}
            </div>
          </>
        )}

        {error && <p className="text-[12px] text-danger">{error}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-line p-3">
        <button type="button" onClick={closeForm}
          className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">
          {m.cancel}
        </button>
        <button type="button" onClick={() => void save()} disabled={!canSave || saving}
          className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-50">
          {m.save}
        </button>
      </div>
    </div>
  );

  const listBody = (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {rows.length === 0 ? (
        <div className="flex h-[93px] flex-col items-center justify-center gap-2 p-4 text-center">
          <SearchIcon className="size-8 text-[#AAB3C0]" />
          <p className="text-[14px] text-[#AAB3C0]">{m.empty}</p>
        </div>
      ) : (
        <ul className="py-1">
          {isLandmark
            ? (rows as Landmark[]).map((row) => (
              <li key={row.id}>
                <div className={`group flex h-[51px] items-center gap-2 rounded-[10px] border px-1 transition ${selectedId === row.id ? 'border-[#0AA5CA] bg-[#F3F5F7]' : 'border-transparent hover:bg-[#F3F5F7]'}`}>
                  <button type="button" onClick={() => setSelectedId(row.id)} className="flex min-w-0 flex-1 items-center gap-2 text-start">
                    <span className="grid size-[30px] shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
                      <LandmarkGlyph name={row.icon} className="size-[16px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{row.name}</span>
                      {row.description && <span className="block truncate text-[11px] text-ink-dim">{row.description}</span>}
                    </span>
                  </button>
                  <RowMenu label={m.options} soonLabel={t.nav.soon} items={menuFor(row.id)} />
                </div>
              </li>
            ))
            : (rows as Road[]).map((row) => (
              <li key={row.id}>
                <div className={`group flex h-[51px] items-center gap-2 rounded-[10px] border px-1 transition ${selectedId === row.id ? 'border-[#0AA5CA] bg-[#F3F5F7]' : 'border-transparent hover:bg-[#F3F5F7]'}`}>
                  <button type="button" onClick={() => setSelectedId(row.id)} className="flex min-w-0 flex-1 items-center gap-2 text-start">
                    <span className="size-[16px] shrink-0 rounded-full ring-1 ring-black/10" style={{ background: row.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{row.name}</span>
                      <span className="block truncate text-[11px] text-ink-dim">{m.points(row.points?.length ?? 0)}</span>
                    </span>
                  </button>
                  <RowMenu label={m.options} soonLabel={t.nav.soon} items={menuFor(row.id)} />
                </div>
              </li>
            ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="relative h-full w-full">
      <MapLayersMap
        landmarks={showOnMap ? landmarks : []}
        roads={showOnMap ? roads : []}
        draftPin={form && isLandmark && landmark.lat != null && landmark.lon != null ? { lat: landmark.lat, lon: landmark.lon } : null}
        draftLine={form && !isLandmark ? road.points : []}
        draftColor={!isLandmark && road.color ? road.color : '#1938ff'}
        selectedId={selectedId}
        onPick={pick}
        onSelect={setSelectedId}
      />

      {/* The height cap sits on the card itself: max-h-full on a child of a content-sized flex box
          resolves to nothing, so the open form grew past the viewport and pushed the page down,
          leaving a white strip under the map. */}
      <div className="absolute start-3 md:start-[calc(0.75rem+var(--nav-extra))] top-3 z-[1000] flex items-start">
        <div className="pointer-events-auto flex max-h-[calc(100dvh-1.5rem)] w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5">
          {header}
          {!form && searchRow}
          {form ? formBody : listBody}
        </div>
      </div>

      {!showOnMap && (
        <div className="pointer-events-none absolute start-1/2 top-3 z-[1000] -translate-x-1/2 rounded-[8px] bg-[#FEFAF5] px-3 py-1.5 text-[12px] font-medium text-[#572A00] shadow-lg">
          {m.hiddenOnMap}
        </div>
      )}

      {confirm && (
        <ConfirmDialog title={m.deleteTitle} body={m.deleteBody} confirm={m.confirm} cancel={m.cancel}
          onConfirm={() => void remove(confirm)} onCancel={() => setConfirm(null)} />
      )}

      {groupOpen && (
        <Modal open title={m.addGroup} onClose={() => setGroupOpen(false)} closeLabel={m.cancel} width="max-w-sm">
          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-ink">{m.groupName}</span>
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} aria-label={m.groupName}
              className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none" />
          </label>
          <div className="mt-4 flex items-center gap-2">
            <button type="button" onClick={() => void addGroup()}
              className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong">{m.save}</button>
            <button type="button" onClick={() => setGroupOpen(false)}
              className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{m.cancel}</button>
          </div>
        </Modal>
      )}

      {toast && (
        <div role="status"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[2100] -translate-x-1/2 rounded-[10px] bg-[#00AD5C] px-4 py-2 text-[13px] font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
