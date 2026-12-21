'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { Driver, Vehicle } from '@/lib/types';
import { DEFAULT_DRIVER_PREFS, DRIVER_PREFS_KEY, driverQuery, readDriverPrefs, type DriverPrefs } from '@/lib/drivers';

/**
 * The drivers screen's state: the rows one page asks for, the two filters, the saved settings, and the
 * three dialogs (the form, the settings, and the delete confirmation).
 *
 * A read carries a generation: the search fires while a page is still loading, and a late answer for
 * an older query must not replace the newer one.
 */
export function useDrivers() {
  const [rows, setRows] = useState<Driver[]>([]);
  const [total, setTotal] = useState(0);
  const [vehicles, setVehicles] = useState<{ id: string; name: string }[]>([]);
  const [query, setQuery] = useState('');
  const [settled, setSettled] = useState('');
  const [filterVehicleIds, setFilterVehicleIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [prefs, setPrefs] = useState<DriverPrefs>(DEFAULT_DRIVER_PREFS);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; driver: Driver | null }>({ open: false, driver: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [removing, setRemoving] = useState<Driver | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const generation = useRef(0);

  // The saved settings are the browser's, read once: a failed read leaves the platform's defaults.
  useEffect(() => { setPrefs(readDriverPrefs(localStorage.getItem(DRIVER_PREFS_KEY))); }, []);

  // Typing does not fire a request per key: the box settles for a moment first.
  useEffect(() => {
    const id = setTimeout(() => { setSettled(query); setPage(1); }, 250);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    let alive = true;
    api<Vehicle[]>('/vehicles')
      .then((fleet) => { if (alive) setVehicles(fleet.map((v) => ({ id: v.id, name: v.name }))); })
      .catch(() => { /* the form's picker stays empty; the table still works */ });
    return () => { alive = false; };
  }, []);

  const params = useMemo(
    () => driverQuery({
      q: settled, vehicleIds: filterVehicleIds, limit: prefs.pageSize, offset: (page - 1) * prefs.pageSize,
      field: prefs.filterColumn, sort: prefs.sort, dir: prefs.dir,
    }),
    [settled, filterVehicleIds, prefs.pageSize, prefs.filterColumn, prefs.sort, prefs.dir, page],
  );

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    try {
      const answer = await api<{ rows: Driver[]; total: number }>(`/drivers?${params}`);
      if (mine !== generation.current) return;
      setRows(answer.rows);
      setTotal(answer.total);
      setFailed(false);
    } catch {
      if (mine === generation.current) setFailed(true);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [params]);

  useEffect(() => { void load(); }, [load, tick]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  const savePrefs = useCallback((next: DriverPrefs) => {
    setPrefs(next);
    setPage(1);
    try { localStorage.setItem(DRIVER_PREFS_KEY, JSON.stringify(next)); } catch { /* a full or blocked store keeps the session's choice */ }
  }, []);

  const remove = useCallback(async () => {
    if (!removing) return;
    await api(`/drivers/${removing.id}`, { method: 'DELETE' });
    setRemoving(null);
    setTick((n) => n + 1);
  }, [removing]);

  return {
    rows, total, vehicles, query, setQuery, filterVehicleIds, setFilterVehicleIds,
    page, setPage, prefs, savePrefs, loading, failed, dialog, setDialog,
    settingsOpen, setSettingsOpen, removing, setRemoving, toast, setToast,
    refresh: () => setTick((n) => n + 1), remove,
  };
}
