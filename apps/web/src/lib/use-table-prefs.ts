'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { VehiclesTablePrefs } from './types';

const STORAGE_KEY = 'awcit.table.prefs';

/** The platform's own default: five columns, by name, ascending, twenty rows. */
export const DEFAULT_PREFS: VehiclesTablePrefs = {
  columns: ['name', 'imei', 'online', 'lastSeen', 'simExpires'], sort: 'name', dir: 'asc', pageSize: 20,
};

/**
 * The table settings, read from the user's profile and written back there; localStorage is the
 * fallback for a profile call that fails, so the screen still opens the way the user left it.
 */
export function useTablePrefs() {
  const [prefs, setPrefs] = useState<VehiclesTablePrefs>(DEFAULT_PREFS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const next = await api<VehiclesTablePrefs>('/preferences/vehicles-table');
        if (alive) setPrefs(next);
      } catch {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw && alive) setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<VehiclesTablePrefs>) });
        } catch { /* a broken saved value just means the defaults */ }
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  const save = useCallback((next: VehiclesTablePrefs) => {
    setPrefs(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    api('/preferences/vehicles-table', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
  }, []);

  return { prefs, ready, save };
}
