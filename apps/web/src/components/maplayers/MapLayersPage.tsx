'use client';
import { LoadError } from '@/components/ui/LoadError';
import { useMapLayers, type Kind } from './useMapLayers';
import dynamic from 'next/dynamic';

import type { Landmark, Road } from '@/lib/types';
import { ICONS_PER_PAGE, LANDMARK_ICONS, type LandmarkDraft, type RoadDraft } from '@/lib/maplayers';
import { RowMenu } from '@/components/ui/RowMenu';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/geofences/ConfirmDialog';
import { EyeIcon, EyeOffIcon, PlusIcon, SearchIcon, RoadIcon, PoiIcon, CloseIcon } from '@/components/ui/icons';
import { FormActions, FormProvider, useFormContext } from '@/components/ui/form';
import { LandmarkGlyph } from './LandmarkGlyph';
import type { useT } from '@/lib/i18n';

const MapLayersMap = dynamic(() => import('./MapLayersMap'), { ssr: false });

export type { MapGroup } from './useMapLayers';

type M = ReturnType<typeof useT>['maplayers'];
type MapGroupRow = { id: string; name: string };

/** The first message under a field, whatever shape that field's error object has. */
function messageOf(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === 'string' ? message : undefined;
  }
  return undefined;
}

/** The group field, shared by the two forms: the account's groups of this kind, and a + to add one. */
function GroupSelect({ m, groups, value, onChange, onAdd }: {
  m: M; groups: MapGroupRow[]; value: string | null; onChange: (id: string | null) => void; onAdd: () => void;
}) {
  return (
    <div>
      <span className="mb-1 block text-[12px] font-medium text-ink">{m.group}</span>
      <div className="flex items-center gap-1.5">
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={m.group}
          className="h-[34px] min-w-0 flex-1 rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none">
          <option value="">{m.chooseGroup}</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button type="button" onClick={onAdd} aria-label={m.addGroup} title={m.addGroup}
          className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-[13px]" />
        </button>
      </div>
    </div>
  );
}

const inputClass = 'h-[34px] w-full rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none placeholder:text-[#C5CAD3]';
const fieldLabel = 'mb-1 block text-[12px] font-medium text-ink';

/**
 * The landmark's own fields. The point comes from the map, so this form never asks for it: it shows
 * the hint until one is placed, and the store's error line says the same thing if a save is tried
 * without one. The icon grid and its pager are the platform's, unchanged.
 */
function LandmarkForm({ m, groups, onAddGroup, onCancel, onSave, iconPage, setIconPage, iconPageCount }: {
  m: M; groups: MapGroupRow[]; onAddGroup: () => void; onCancel: () => void; onSave: () => void;
  iconPage: number; setIconPage: (next: number) => void; iconPageCount: number;
}) {
  const { register, setValue, watch, formState } = useFormContext<LandmarkDraft>();
  const draft = watch();
  const shapeError = messageOf(formState.errors.lat);

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <label className="block">
          <span className={fieldLabel}>{m.name}</span>
          <input {...register('name')} placeholder={m.namePlaceholder} aria-label={m.name} className={inputClass} />
        </label>

        <label className="block">
          <span className={fieldLabel}>{m.description}</span>
          <textarea value={draft.description} onChange={(e) => setValue('description', e.target.value, { shouldDirty: true })}
            placeholder={m.descriptionPlaceholder} rows={3} aria-label={m.description}
            className="w-full rounded-[8px] border border-line bg-shell px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-[#C5CAD3]" />
        </label>

        <GroupSelect m={m} groups={groups} value={draft.groupId} onAdd={onAddGroup}
          onChange={(id) => setValue('groupId', id, { shouldDirty: true })} />

        <div>
          <span className={fieldLabel}>{m.icon}</span>
          <div className="grid grid-cols-4 justify-items-center gap-2 rounded-[10px] border border-line p-2">
            {LANDMARK_ICONS.slice(iconPage * ICONS_PER_PAGE, (iconPage + 1) * ICONS_PER_PAGE).map((key) => (
              <button key={key} type="button" onClick={() => setValue('icon', key, { shouldDirty: true })}
                aria-label={key} title={key} aria-pressed={draft.icon === key}
                className={`grid size-[42px] place-items-center rounded-full border transition ${draft.icon === key ? 'border-2 border-brand bg-brand-soft text-brand' : 'border-line text-[#6B7485] hover:bg-shell-2'}`}>
                <LandmarkGlyph name={key} className="size-[20px]" />
              </button>
            ))}
          </div>
          {/* The pager under the grid, laid out like the platform's own icon picker. */}
          <div dir="ltr" className="mt-1.5 flex items-center justify-center gap-1 text-[11.5px] text-[#6B7485]">
            <button type="button" onClick={() => setIconPage(Math.max(0, iconPage - 1))} disabled={iconPage === 0}
              aria-label="prev" className="grid size-6 place-items-center rounded-[6px] hover:bg-shell-2 disabled:opacity-40">{'‹'}</button>
            {Array.from({ length: iconPageCount }, (_, i) => (
              <button key={i} type="button" onClick={() => setIconPage(i)} aria-pressed={iconPage === i} aria-label={`page-${i + 1}`}
                className={`grid size-6 place-items-center rounded-[6px] text-[11.5px] ${iconPage === i ? 'bg-brand font-bold text-white' : 'hover:bg-shell-2'}`}>{i + 1}</button>
            ))}
            <button type="button" onClick={() => setIconPage(Math.min(iconPageCount - 1, iconPage + 1))} disabled={iconPage >= iconPageCount - 1}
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

        {draft.lat == null && (
          <p className="rounded-[8px] bg-[#F3F5F7] px-2 py-1.5 text-[11.5px] text-[#6B7485]">{m.pickPoint}</p>
        )}
        {shapeError && <p className="text-[12px] text-danger">{shapeError}</p>}
      </div>

      <div className="flex shrink-0 items-center border-t border-line p-3">
        <FormActions submitLabel={m.save} cancelLabel={m.cancel} onCancel={onCancel} submitting={formState.isSubmitting} />
      </div>
    </form>
  );
}

/** The road's own fields: its colour, its group, and the corners the map is collecting. */
function RoadForm({ m, groups, onAddGroup, onCancel, onSave, swatch }: {
  m: M; groups: MapGroupRow[]; onAddGroup: () => void; onCancel: () => void; onSave: () => void; swatch: string;
}) {
  const { register, setValue, watch, formState } = useFormContext<RoadDraft>();
  const draft = watch();
  const shapeError = messageOf(formState.errors.points);

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <label className="block">
          <span className={fieldLabel}>{m.name}</span>
          <input {...register('name')} placeholder={m.namePlaceholder} aria-label={m.name} className={inputClass} />
        </label>

        <div>
          <span className={fieldLabel}>{m.color}</span>
          <div className="flex h-[34px] items-center gap-2 rounded-[8px] border border-line bg-shell px-2" dir="ltr">
            <input value={draft.color} onChange={(e) => setValue('color', e.target.value, { shouldDirty: true })}
              aria-label={m.color} className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none" />
            <label className="relative grid size-[22px] shrink-0 cursor-pointer place-items-center rounded-full border border-line"
              style={{ background: swatch }}>
              <input type="color" value={swatch} onChange={(e) => setValue('color', e.target.value, { shouldDirty: true })}
                aria-label={m.colorSwatch} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
          </div>
        </div>

        <GroupSelect m={m} groups={groups} value={draft.groupId} onAdd={onAddGroup}
          onChange={(id) => setValue('groupId', id, { shouldDirty: true })} />

        <div className="rounded-[8px] bg-[#F3F5F7] px-2 py-1.5">
          <p className="text-[11.5px] text-[#6B7485]">{draft.points.length === 0 ? m.pickLine : m.points(draft.points.length)}</p>
          {draft.points.length > 0 && (
            <button type="button" onClick={() => setValue('points', draft.points.slice(0, -1), { shouldDirty: true })}
              className="mt-1 text-[11.5px] font-bold text-brand-ink underline">{m.undoPoint}</button>
          )}
        </div>
        {shapeError && <p className="text-[12px] text-danger">{shapeError}</p>}
      </div>

      <div className="flex shrink-0 items-center border-t border-line p-3">
        <FormActions submitLabel={m.save} cancelLabel={m.cancel} onCancel={onCancel} submitting={formState.isSubmitting} />
      </div>
    </form>
  );
}

/**
 * The landmarks screen and the roads screen: the map fills the screen, the layer's panel floats over
 * it with the search and the +, the form opens inside that panel, and the drawn item lands on the map.
 *
 * Each of the two forms is its own store, owned by the hook; the form's body reads that store through
 * the context, and the map's clicks write into the same one.
 */
export function MapLayersPage({ kind }: { kind: Kind }) {
  const {
    t, m, isLandmark, landmarks, roads, query,
    setQuery, form, landmarkForm, roadForm, landmark, road,
    confirm, setConfirm, selectedId, setSelectedId,
    showOnMap, setShowOnMap, groupOpen, setGroupOpen, groupName, setGroupName,
    iconPage, setIconPage, iconPageCount, swatch, rows,
    myGroups, openCreate, closeForm, pick, save, remove,
    addGroup, menuFor, failed,
  } = useMapLayers({ kind });
  const header = (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3">
      {isLandmark ? <PoiIcon className="size-4 shrink-0 text-brand" /> : <RoadIcon className="size-4 shrink-0 text-brand" />}
      <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{isLandmark ? m.landmarks : m.roads}</h1>
      <button type="button" role="switch" aria-checked={showOnMap} onClick={() => setShowOnMap(!showOnMap)}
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

      {isLandmark ? (
        <FormProvider {...landmarkForm}>
          <LandmarkForm m={m} groups={myGroups} onAddGroup={() => setGroupOpen(true)} onCancel={closeForm}
            onSave={save} iconPage={iconPage} setIconPage={setIconPage} iconPageCount={iconPageCount} />
        </FormProvider>
      ) : (
        <FormProvider {...roadForm}>
          <RoadForm m={m} groups={myGroups} onAddGroup={() => setGroupOpen(true)} onCancel={closeForm}
            onSave={save} swatch={swatch} />
        </FormProvider>
      )}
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
      {failed && <LoadError />}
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
    </div>
  );
}
