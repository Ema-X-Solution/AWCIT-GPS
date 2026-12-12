'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import type { Landmark, Road } from '@/lib/types';
import { EMPTY_LANDMARK, EMPTY_ROAD, ICONS_PER_PAGE, LANDMARK_ICONS, canSaveLandmark, canSaveRoad, landmarkBody, landmarkDraft, roadBody, roadDraft, type LandmarkDraft, type Point, type RoadDraft } from '@/lib/maplayers';
import { type MenuAction } from '@/components/ui/RowMenu';

export interface MapGroup { id: string; name: string; kind: string }

export type Kind = 'landmark' | 'road';
type FormState = { mode: 'create' | 'edit'; id?: string } | null;

export function useMapLayers({ kind }: { kind: Kind }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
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
      api<Landmark[]>('/landmarks'),
      api<Road[]>('/roads'),
    ]);
    setLandmarks(pins);
    setRoads(lines);
  }, []);
  const loadGroups = useCallback(async () => setGroups(await api<MapGroup[]>('/map-groups')), []);

  useEffect(() => { void load().catch(() => setFailed(true)); void loadGroups().catch(() => setFailed(true)); }, [load, loadGroups]);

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
    try {
      await api(isLandmark ? `/landmarks/${id}` : `/roads/${id}`, { method: 'DELETE' });
    } catch { setFailed(true); setConfirm(null); return; }
    setConfirm(null);
    if (form?.id === id) closeForm();
    if (selectedId === id) setSelectedId(null);
    await load();
    setToast(m.deleted);
  }

  async function addGroup() {
    const name = groupName.trim();
    if (!name) return;
    const created = await api<MapGroup>('/map-groups', { method: 'POST', body: JSON.stringify({ name, kind }) }).catch(() => { setFailed(true); return null; });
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

  return {
    t, m, isLandmark, landmarks, roads, query,
    setQuery, form, landmark, setLandmark, road, setRoad,
    saving, error, confirm, setConfirm, selectedId, setSelectedId,
    showOnMap, setShowOnMap, groupOpen, setGroupOpen, groupName, setGroupName,
    toast, iconPage, setIconPage, iconPageCount, swatch, rows,
    myGroups, openCreate, closeForm, pick, save, remove,
    addGroup, menuFor, canSave, failed,
  };
}
