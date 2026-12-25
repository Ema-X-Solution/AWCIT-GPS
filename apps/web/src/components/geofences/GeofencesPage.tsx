'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import type { Geofence, GeofenceGroup, GeofencePoint, Vehicle } from '@/lib/types';
import {
  distanceMeters, draftFrom, EMPTY_DRAFT, geofenceDraftSchema, toFenceBody, visibleRows,
  type GeofenceSortKey,
} from '@/lib/geofence';
import type { MenuAction } from '@/components/ui/RowMenu';
import { FormProvider, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { GeofencePanel } from './GeofencePanel';
import { GeofenceForm } from './GeofenceForm';
import { GeofenceTable } from './GeofenceTable';
import { ConfirmDialog } from './ConfirmDialog';
import { VehiclesDialog } from './VehiclesDialog';
import { GroupDialog } from './GroupDialog';
import { apiErrorMessage } from '@/lib/api-error';
import { useGeofences } from '@/lib/use-geofences';
import { useVehicles } from '@/lib/use-vehicles';

// Leaflet touches `window`, so the drawing only loads in the browser.
const GeofenceLayer = dynamic(() => import('./GeofenceLayer').then((m) => m.GeofenceLayer), { ssr: false });

type FormState = { mode: 'create' | 'edit'; id?: string } | null;

/**
 * The zones screen, laid out the way the platform lays it out: the map fills the screen and the
 * zone panel floats over it, the add button opens the form inside that same panel, and the list
 * toggle swaps the map for the table.
 *
 * The zone being drawn is one form store, owned here, because two things write to it: the panel's
 * fields and the map's clicks. The map's `pick` puts a corner or a radius into it, the form's
 * controls read it back through the same context, and the save sends what the store holds.
 */
export function GeofencesPage() {
  const t = useT();
  const [fences, setFences] = useState<Geofence[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'map' | 'table'>('map');
  const [showZones, setShowZones] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(null);
  const [confirm, setConfirm] = useState<Geofence | null>(null);
  const [linking, setLinking] = useState<Geofence | null>(null);
  const [groups, setGroups] = useState<GeofenceGroup[]>([]);
  const [groupOpen, setGroupOpen] = useState(false);
  const [sortKey, setSortKey] = useState<GeofenceSortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [folded, setFolded] = useState(false);
  // Once the first corner is clicked the polygon is finished, so the map stops taking corners.
  const [shapeDone, setShapeDone] = useState(false);
  const router = useRouter();
  const isAdmin = tokenRole() === 'admin';

  const schema = useMemo(() => geofenceDraftSchema(t.geofences.incomplete), [t.geofences.incomplete]);
  const fenceForm = useZodForm(schema, { defaultValues: EMPTY_DRAFT });
  const { watch, getValues, setValue, reset, handleSubmit, formState } = fenceForm;
  const draft = watch();

  const { fences: sharedFences, reload: reloadFences } = useGeofences();
  const { vehicles: sharedVehicles } = useVehicles();
  const load = useCallback(async () => { await reloadFences(); }, [reloadFences]);
  const loadGroups = useCallback(async () => setGroups(await api<GeofenceGroup[]>('/geofences/groups')), []);
  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);
  useEffect(() => { setFences(sharedFences); }, [sharedFences]);
  useEffect(() => { setVehicles(sharedVehicles); }, [sharedVehicles]);

  const rows = useMemo(() => visibleRows(fences, query, true), [fences, query]);
  const drawn = useMemo(() => (showZones ? rows.filter((f) => f.visible) : []), [rows, showZones]);

  const openCreate = () => { reset({ ...EMPTY_DRAFT }); setShapeDone(false); setForm({ mode: 'create' }); };
  const openEdit = (f: Geofence) => { reset(draftFrom(f)); setShapeDone(false); setSelectedId(f.id); setForm({ mode: 'edit', id: f.id }); };
  const closeForm = () => { setForm(null); setShapeDone(false); };

  /** A map click: a new corner for a polygon, the centre then the radius for a circle. */
  const pick = (p: GeofencePoint) => {
    if (!form || shapeDone) return;
    const d = getValues();
    if (d.shape === 'polygon') {
      setValue('polygon', [...d.polygon, p], { shouldDirty: true });
      return;
    }
    if (!d.center) {
      setValue('center', p, { shouldDirty: true });
      setValue('radiusM', null, { shouldDirty: true });
      return;
    }
    setValue('radiusM', Math.max(10, Math.round(distanceMeters(d.center.lat, d.center.lon, p.lat, p.lon))), { shouldDirty: true });
  };

  const save = handleSubmit(async (values) => {
    if (!form) return;
    try {
      const body = toFenceBody(values);
      if (form.mode === 'edit' && form.id) await api(`/geofences/${form.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api('/geofences', { method: 'POST', body: JSON.stringify(body) });
      await load();
      notify.success(t.geofences.groupSaved);
      closeForm();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

  async function toggleVisible(f: Geofence) {
    const visible = !f.visible;
    setFences((list) => list.map((x) => (x.id === f.id ? { ...x, visible } : x)));
    try {
      await api(`/geofences/${f.id}/visibility`, { method: 'PATCH', body: JSON.stringify({ visible }) });
    } catch {
      setFences((list) => list.map((x) => (x.id === f.id ? { ...x, visible: !visible } : x)));
    }
  }

  async function remove(f: Geofence) {
    await api(`/geofences/${f.id}`, { method: 'DELETE' });
    setConfirm(null);
    if (form?.id === f.id) closeForm();
    await load();
  }

  async function linkVehicles(ids: string[]) {
    if (!linking) return;
    await api(`/geofences/${linking.id}`, { method: 'PATCH', body: JSON.stringify({ vehicleIds: ids }) });
    setLinking(null);
    await load();
  }

  const menuFor = (f: Geofence): MenuAction[] => (isAdmin ? [
    { key: 'edit', label: t.geofences.edit, icon: 'edit', onSelect: () => openEdit(f) },
    { key: 'vehicles', label: t.geofences.vehicles, icon: 'sharings', onSelect: () => setLinking(f) },
    { key: 'delete', label: t.geofences.remove, onSelect: () => setConfirm(f) },
  ] : []);

  const sortBy = (key: GeofenceSortKey) => {
    if (key === sortKey) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  };

  if (view === 'table') {
    return (
      <GeofenceTable fences={rows} query={query} onQuery={setQuery} onBack={() => setView('map')}
        onAdd={isAdmin ? openCreate : undefined} onEdit={openEdit} onDelete={setConfirm}
        onToggleVisible={toggleVisible} sortKey={sortKey} sortDir={sortDir} onSort={sortBy} />
    );
  }

  return (
    <div className="relative h-full w-full">
      {/* The zones and the one being drawn, on the shell's own map: the fleet's tiles, centre and
          cars are the ones the vehicles screen left. */}
      <GeofenceLayer fences={drawn} selectedId={selectedId} onSelect={setSelectedId}
        onPick={pick} onFinish={() => setShapeDone(true)}
        draft={form ? { shape: draft.shape, polygon: draft.polygon, center: draft.center, radiusM: draft.radiusM, color: draft.color } : null} />

      {/* The vehicles panel opens on the start edge at 12px; the zones panel opens there too. */}
      <div className="absolute start-3 top-3 z-[1000] flex max-h-[calc(100dvh-1.5rem)] items-start">
        <GeofencePanel fences={rows} query={query} onQuery={setQuery} showZones={showZones} onShowZones={setShowZones}
          selectedId={selectedId} onSelect={setSelectedId} onAdd={isAdmin && !form ? openCreate : undefined}
          onTableView={() => setView('table')} onGroups={() => router.push('/geofences/groups')}
          onToggleVisible={toggleVisible} menuFor={menuFor} canEdit={isAdmin}
          replacing={form !== null} folded={folded} onFold={setFolded}>
          {form && (
            <FormProvider {...fenceForm}>
              <GeofenceForm groups={groups} onAddGroup={() => setGroupOpen(true)}
                onCancel={closeForm} onSave={() => { void save(); }}
                onShapeChange={() => setShapeDone(false)} />
            </FormProvider>
          )}
        </GeofencePanel>
      </div>

      {form && !shapeDone && (draft.shape === 'polygon' ? draft.polygon.length === 0 : draft.center === null) && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-[8px] bg-[#0A152F]/85 px-3 py-1.5 text-[12px] font-medium text-white shadow-lg">
          {t.geofences.drawHint}
        </div>
      )}

      {confirm && (
        <ConfirmDialog title={t.geofences.confirmTitle} body={t.geofences.confirmBody} confirm={t.geofences.confirmYes}
          cancel={t.common.cancel} onConfirm={() => void remove(confirm)} onCancel={() => setConfirm(null)} />
      )}
      {linking && (
        <VehiclesDialog vehicles={vehicles} selected={linking.vehicleIds} onSave={(ids) => void linkVehicles(ids)} onClose={() => setLinking(null)} />
      )}

      {groupOpen && (
        <GroupDialog open group={null} zones={fences}
          onClose={() => setGroupOpen(false)}
          onSaved={(created) => { setValue('groupId', created.id, { shouldDirty: true }); void loadGroups(); }} />
      )}
    </div>
  );
}
