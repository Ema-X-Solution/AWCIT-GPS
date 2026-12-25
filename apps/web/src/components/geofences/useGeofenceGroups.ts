'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { useDismissable } from '@/lib/use-dismissable';

import type { Geofence, GeofenceGroup } from '@/lib/types';
import { notify } from '@/components/ui/toast';
import { useGeofences } from '@/lib/use-geofences';

interface Menu { group: GeofenceGroup; top: number; left: number; arrow: number }

export function useGeofenceGroups() {
  const t = useT();
  const g = t.geofences;
  const [groups, setGroups] = useState<GeofenceGroup[]>([]);
  const [zones, setZones] = useState<Geofence[]>([]);
  const [query, setQuery] = useState('');
  const [perPage, setPerPage] = useState(20);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<GeofenceGroup | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [removing, setRemoving] = useState<GeofenceGroup | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const menuBox = useDismissable<HTMLDivElement>(!!menu, () => setMenu(null));
  // The zones come from the page's shared copy instead of a second read of the same list.
  const { fences: sharedZones } = useGeofences();
  useEffect(() => { setZones(sharedZones); }, [sharedZones]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<GeofenceGroup[]>('/geofences/groups')
      .then((rows) => { if (!alive) return; setGroups(rows); })
      .catch(() => { if (alive) setFailed(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tick]);

  useEffect(() => {
    if (!removing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setRemoving(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [removing]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const rows = useMemo(
    () => groups.filter((x) => x.name.includes(query.trim())),
    [groups, query],
  );
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(page, pages);
  const slice = rows.slice((current - 1) * perPage, current * perPage);

  const openMenu = (group: GeofenceGroup, button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const width = 160;
    const left = Math.min(Math.max(8, r.right - width), Math.max(8, window.innerWidth - width - 8));
    setMenu({ group, top: r.bottom + 6, left, arrow: r.left + r.width / 2 - left - 5 });
  };

  const remove = async () => {
    if (!removing) return;
    try { await api(`/geofences/groups/${removing.id}`, { method: 'DELETE' }); } catch { setFailed(true); setRemoving(null); return; }
    setRemoving(null);
    notify.success(g.groupDeleted);
    refresh();
  };

  return {
    failed, t, g, zones, query, setQuery,
    perPage, setPerPage, setPage, editing, setEditing, dialogOpen,
    setDialogOpen, menu, setMenu, removing, setRemoving, loading, menuBox, refresh, rows, pages,
    current, slice, openMenu, remove,
  };
}
