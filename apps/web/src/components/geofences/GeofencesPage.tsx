'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import type { Geofence, GeofenceGroup, GeofencePoint, Vehicle } from '@/lib/types';
import {
  canSaveDraft, distanceMeters, draftFrom, EMPTY_DRAFT, toFenceBody, visibleRows,
  type GeofenceDraft, type GeofenceSortKey,
} from '@/lib/geofence';
import type { MenuAction } from '@/components/ui/RowMenu';
import { GeofencePanel } from './GeofencePanel';
import { GeofenceForm } from './GeofenceForm';
import { GeofenceTable } from './GeofenceTable';
import { ConfirmDialog } from './ConfirmDialog';
import { VehiclesDialog } from './VehiclesDialog';
import { GroupDialog } from './GroupDialog';

const GeofenceMap = dynamic(() => import('./GeofenceMap'), { ssr: false });

type FormState = { mode: 'create' | 'edit'; id?: string } | null;

/**
 * The zones screen, laid out the way the platform lays it out: the map fills the screen and the
 * zone panel floats over it, the add button opens the form inside that same panel, and the list
 * toggle swaps the map for the table.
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
  const [draft, setDraft] = useState<GeofenceDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Geofence | null>(null);
  const [linking, setLinking] = useState<Geofence | null>(null);
  const [groups, setGroups] = useState<GeofenceGroup[]>([]);
  const [groupOpen, setGroupOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<GeofenceSortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [folded, setFolded] = useState(false);
  // Once the first corner is clicked the polygon is finished, so the map stops taking corners.
  const [shapeDone, setShapeDone] = useState(false);
  const router = useRouter();
  const isAdmin = tokenRole() === 'admin';

  const load = useCallback(async () => setFences(await api<Geofence[]>('/geofences')), []);
  const loadGroups = useCallback(async () => setGroups(await api<GeofenceGroup[]>('/geofences/groups')), []);
  useEffect(() => {
    void load();
    void loadGroups();
    api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => setVehicles([]));
  }, [load, loadGroups]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const rows = useMemo(() => visibleRows(fences, query, true), [fences, query]);
  const drawn = useMemo(() => (showZones ? rows.filter((f) => f.visible) : []), [rows, showZones]);

  const openCreate = () => { setDraft({ ...EMPTY_DRAFT }); setError(''); setShapeDone(false); setForm({ mode: 'create' }); };
  const openEdit = (f: Geofence) => { setDraft(draftFrom(f)); setError(''); setShapeDone(false); setSelectedId(f.id); setForm({ mode: 'edit', id: f.id }); };
  const closeForm = () => { setForm(null); setError(''); setShapeDone(false); };

  /** A map click: a new corner for a polygon, the centre then the radius for a circle. */
  const pick = (p: GeofencePoint) => {
    if (!form || shapeDone) return;
    setDraft((d) => {
      if (d.shape === 'polygon') return { ...d, polygon: [...d.polygon, p] };
      if (!d.center) return { ...d, center: p, radiusM: null };
      return { ...d, radiusM: Math.max(10, Math.round(distanceMeters(d.center.lat, d.center.lon, p.lat, p.lon))) };
    });
  };

  async function save() {
    if (!form) return;
    setSaving(true); setError('');
    try {
      const body = toFenceBody(draft);
      if (form.mode === 'edit' && form.id) await api(`/geofences/${form.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api('/geofences', { method: 'POST', body: JSON.stringify(body) });
      await load();
      setToast(t.geofences.groupSaved);
      closeForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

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
      <GeofenceMap fences={drawn} selectedId={selectedId} onSelect={setSelectedId}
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
            <GeofenceForm mode={form.mode} draft={draft} groups={groups}
              onChange={(patch) => { if (patch.shape) setShapeDone(false); setDraft((d) => ({ ...d, ...patch })); }}
              onAddGroup={() => setGroupOpen(true)}
              onCancel={closeForm} onSave={save} saving={saving} error={error}
              canSave={canSaveDraft(draft)} />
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
          onSaved={(created) => { setDraft((d) => ({ ...d, groupId: created.id })); void loadGroups(); setToast(t.geofences.groupSaved); }} />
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
