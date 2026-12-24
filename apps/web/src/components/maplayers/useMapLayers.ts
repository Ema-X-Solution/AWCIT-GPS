'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import type { Landmark, Road } from '@/lib/types';
import {
  EMPTY_LANDMARK, EMPTY_ROAD, ICONS_PER_PAGE, LANDMARK_ICONS,
  landmarkBody, landmarkDraft, landmarkSchema, roadBody, roadDraft, roadSchema,
  type Point,
} from '@/lib/maplayers';
import { useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { type MenuAction } from '@/components/ui/RowMenu';

export interface MapGroup { id: string; name: string; kind: string }

export type Kind = 'landmark' | 'road';
type FormState = { mode: 'create' | 'edit'; id?: string } | null;

/**
 * The landmarks/roads screen's state: the rows, the list's own filters, and the two form stores.
 *
 * There is one store per shape of item - a landmark's fields are not a road's - and only the store
 * for the kind this screen shows is ever opened. The map and the form both write into the same
 * store: `pick` puts the point or the next corner in, the form's controls read it back, and the save
 * sends what the store holds.
 */
export function useMapLayers({ kind }: { kind: Kind }) {
  const t = useT();
  const m = t.maplayers;
  const isLandmark = kind === 'landmark';
  const [failed, setFailed] = useState(false);
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [roads, setRoads] = useState<Road[]>([]);
  const [groups, setGroups] = useState<MapGroup[]>([]);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<FormState>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOnMap, setShowOnMap] = useState(true);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [iconPage, setIconPage] = useState(0);
  const iconPageCount = Math.ceil(LANDMARK_ICONS.length / ICONS_PER_PAGE);

  const incomplete = m.incomplete;
  const landmarkRules = useMemo(() => landmarkSchema(incomplete), [incomplete]);
  const roadRules = useMemo(() => roadSchema(incomplete), [incomplete]);
  const landmarkForm = useZodForm(landmarkRules, { defaultValues: EMPTY_LANDMARK });
  const roadForm = useZodForm(roadRules, { defaultValues: EMPTY_ROAD });
  const landmark = landmarkForm.watch();
  const road = roadForm.watch();
  const swatch = /^#[0-9a-fA-F]{6}$/.test(road.color) ? road.color : '#1938ff';

  const load = useCallback(async () => {
    const [pins, lines] = await Promise.all([
      api<Landmark[]>('/landmarks'),
      api<Road[]>('/roads'),
    ]);
    setLandmarks(pins);
    setRoads(lines);
  }, []);
  const loadGroups = useCallback(async () => setGroups(await api<MapGroup[]>('/map-groups')), []);

  useEffect(() => { void load().catch(() => setFailed(true)); void loadGroups().catch(() => setFailed(true)); }, [load, loadGroups]);

  const rows = useMemo(() => {
    const needle = query.trim();
    if (isLandmark) return landmarks.filter((x) => !needle || x.name.includes(needle));
    return roads.filter((x) => !needle || x.name.includes(needle));
  }, [isLandmark, landmarks, roads, query]);

  const myGroups = useMemo(() => groups.filter((g) => g.kind === kind), [groups, kind]);

  const openCreate = () => {
    setIconPage(0);
    if (isLandmark) landmarkForm.reset({ ...EMPTY_LANDMARK });
    else roadForm.reset({ ...EMPTY_ROAD });
    setForm({ mode: 'create' });
  };
  const openEdit = (id: string) => {
    if (isLandmark) {
      const row = landmarks.find((x) => x.id === id);
      if (!row) return;
      landmarkForm.reset(landmarkDraft(row));
    } else {
      const row = roads.find((x) => x.id === id);
      if (!row) return;
      roadForm.reset(roadDraft(row));
    }
    setSelectedId(id);
    setForm({ mode: 'edit', id });
  };
  const closeForm = () => setForm(null);

  /** A map click: the landmark's point, or the next corner of the road being drawn. */
  const pick = (p: Point) => {
    if (!form) return;
    if (isLandmark) {
      landmarkForm.setValue('lat', p.lat, { shouldDirty: true });
      landmarkForm.setValue('lon', p.lon, { shouldDirty: true });
    } else {
      roadForm.setValue('points', [...roadForm.getValues().points, p], { shouldDirty: true });
    }
  };

  const saveLandmark = landmarkForm.handleSubmit(async (values) => {
    if (!form) return;
    try {
      const body = JSON.stringify(landmarkBody(values));
      if (form.mode === 'edit' && form.id) await api(`/landmarks/${form.id}`, { method: 'PATCH', body });
      else await api('/landmarks', { method: 'POST', body });
      await load();
      notify.success(m.saved);
      closeForm();
    } catch (e) {
      notify.error(e instanceof Error && e.message ? e.message : t.common.error);
    }
  });

  const saveRoad = roadForm.handleSubmit(async (values) => {
    if (!form) return;
    try {
      const body = JSON.stringify(roadBody(values));
      if (form.mode === 'edit' && form.id) await api(`/roads/${form.id}`, { method: 'PATCH', body });
      else await api('/roads', { method: 'POST', body });
      await load();
      notify.success(m.saved);
      closeForm();
    } catch (e) {
      notify.error(e instanceof Error && e.message ? e.message : t.common.error);
    }
  });

  const save = () => { void (isLandmark ? saveLandmark() : saveRoad()); };

  async function remove(id: string) {
    try {
      await api(isLandmark ? `/landmarks/${id}` : `/roads/${id}`, { method: 'DELETE' });
    } catch { setFailed(true); setConfirm(null); return; }
    setConfirm(null);
    if (form?.id === id) closeForm();
    if (selectedId === id) setSelectedId(null);
    await load();
    notify.success(m.deleted);
  }

  async function addGroup() {
    const name = groupName.trim();
    if (!name) return;
    const created = await api<MapGroup>('/map-groups', { method: 'POST', body: JSON.stringify({ name, kind }) }).catch(() => { setFailed(true); return null; });
    setGroupName('');
    setGroupOpen(false);
    if (!created) return;
    await loadGroups();
    if (isLandmark) landmarkForm.setValue('groupId', created.id, { shouldDirty: true });
    else roadForm.setValue('groupId', created.id, { shouldDirty: true });
  }

  const menuFor = (id: string): MenuAction[] => [
    { key: 'edit', label: m.edit, icon: 'edit', onSelect: () => openEdit(id) },
    { key: 'delete', label: m.remove, onSelect: () => setConfirm(id) },
  ];

  return {
    t, m, isLandmark, landmarks, roads, query,
    setQuery, form, landmarkForm, roadForm, landmark, road,
    confirm, setConfirm, selectedId, setSelectedId,
    showOnMap, setShowOnMap, groupOpen, setGroupOpen, groupName, setGroupName,
    iconPage, setIconPage, iconPageCount, swatch, rows,
    myGroups, openCreate, openEdit, closeForm, pick, save, remove,
    addGroup, menuFor, failed,
  };
}
