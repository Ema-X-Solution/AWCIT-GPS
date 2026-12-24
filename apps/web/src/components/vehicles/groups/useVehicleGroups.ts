'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useT } from '@/lib/i18n';
import type { PageSize } from '@/lib/types';
import { api } from '@/lib/api';
import { useDismissable } from '@/lib/use-dismissable';

import type { VehicleGroup } from '@/lib/use-groups';

interface Device { id: string; name: string; plate: string | null; groupId: string | null }
interface Menu { group: VehicleGroup; top: number; left: number; arrow: number }

export function useVehicleGroups() {
  const t = useT();
  const [groups, setGroups] = useState<VehicleGroup[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<'' | 'with' | 'without'>('');
  const [size, setSize] = useState<'' | 'small' | 'large'>('');
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<VehicleGroup | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [removing, setRemoving] = useState<VehicleGroup | null>(null);
  const [showing, setShowing] = useState<VehicleGroup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const menuBox = useDismissable<HTMLDivElement>(!!menu, () => setMenu(null));

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (query.trim()) p.set('q', query.trim());
    if (members) p.set('hasMembers', members);
    if (size === 'small') p.set('maxVehicles', '0');
    if (size === 'large') p.set('minVehicles', '1');
    return p.toString();
  }, [query, members, size]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      api<VehicleGroup[]>(`/vehicles/groups${params ? `?${params}` : ''}`),
      api<Device[]>('/vehicles'),
    ])
      .then(([rows, fleet]) => {
        if (!alive) return;
        setGroups(rows);
        setDevices(fleet.map((v) => ({ id: v.id, name: v.name, plate: v.plate ?? null, groupId: v.groupId })));
      })
      .catch(() => { if (alive) setFailed(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [params, tick]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!removing && !showing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setRemoving(null); setShowing(null); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [removing, showing]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const allChecked = groups.length > 0 && groups.every((g) => selected.includes(g.id));
  const pages = Math.max(1, Math.ceil(groups.length / pageSize));
  const current = Math.min(page, pages);
  const slice = groups.slice((current - 1) * pageSize, current * pageSize);

  const openMenu = (group: VehicleGroup, button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const width = 160;
    const left = Math.min(Math.max(8, r.right - width), Math.max(8, window.innerWidth - width - 8));
    setMenu({ group, top: r.bottom + 6, left, arrow: r.left + r.width / 2 - left - 5 });
  };

  /**
   * Saves the two forwarding fields. The switch is one tap, so it updates the row at once and rolls
   * back if the api refuses - a switch that waits for a round trip before moving reads as broken.
   */
  const saveSettings = async (group: VehicleGroup, patch: { entity?: string | null; electronEnabled?: boolean }) => {
    const before = groups;
    setGroups((rows) => rows.map((g) => (g.id === group.id ? { ...g, ...patch } : g)));
    setSavingId(group.id);
    try {
      const saved = await api<VehicleGroup>(`/vehicles/groups/${group.id}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setGroups((rows) => rows.map((g) => (g.id === group.id ? { ...g, ...saved } : g)));
      setToast(t.groups.forwardingSaved);
      return true;
    } catch {
      setGroups(before);
      setToast(t.groups.forwardingFailed);
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const toggleForwarding = (group: VehicleGroup) => saveSettings(group, { electronEnabled: !group.electronEnabled });

  const remove = async () => {
    if (!removing) return;
    try { await api(`/vehicles/groups/${removing.id}`, { method: 'DELETE' }); } catch { setFailed(true); setRemoving(null); return; }
    setRemoving(null);
    setToast(t.groups.deletedToast);
    refresh();
  };

  const memberDevices = showing ? devices.filter((d) => d.groupId === showing.id) : [];

  return {
    failed, t, groups, devices, query, setQuery,
    members, setMembers, size, setSize, pageSize, setPageSize,
    setPage, page, selected, setSelected, editing, setEditing, dialogOpen,
    setDialogOpen, menu, setMenu, removing, setRemoving, showing,
    setShowing, toast, setToast, loading, menuBox, refresh,
    allChecked, pages, current, slice, openMenu, remove,
    memberDevices, saveSettings, toggleForwarding, savingId,
  };
}
