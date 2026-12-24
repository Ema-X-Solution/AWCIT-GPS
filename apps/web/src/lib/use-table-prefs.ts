'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { DEFAULT_ALERT_PREFS, type AlertsTablePrefs } from './alerts';
import type { VehiclesTablePrefs } from './types';

const STORAGE_KEY = 'awcit.table.prefs';
const ALERTS_STORAGE_KEY = 'awcit.alerts.table.prefs';

/** The platform's own default: five columns, by name, ascending, twenty rows. */
export const DEFAULT_PREFS: VehiclesTablePrefs = {
  columns: ['name', 'imei', 'online', 'lastSeen', 'simExpires'], sort: 'name', dir: 'asc', pageSize: 20,
};

/**
 * The table settings, read from the user's profile and written back there; localStorage is the
 * fallback for a profile call that fails, so the screen still opens the way the user left it.
 */
function usePrefs<T extends object>(url: string, storageKey: string, defaults: T) {
  const [prefs, setPrefs] = useState<T>(defaults);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const next = await api<T>(url);
        if (alive) setPrefs(next);
      } catch {
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw && alive) setPrefs({ ...defaults, ...(JSON.parse(raw) as Partial<T>) } as T);
        } catch { /* a broken saved value just means the defaults */ }
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => { alive = false; };
  }, [url, storageKey, defaults]);

  const save = useCallback((next: T) => {
    setPrefs(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* private mode */ }
    api(url, { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
  }, [url, storageKey]);

  return { prefs, ready, save };
}

/** The vehicles table's settings. */
export function useTablePrefs() {
  return usePrefs<VehiclesTablePrefs>('/preferences/vehicles-table', STORAGE_KEY, DEFAULT_PREFS);
}

/** The events table's settings, the same way: the profile first, the browser's own copy behind it. */
export function useAlertsTablePrefs() {
  return usePrefs<AlertsTablePrefs>('/preferences/alerts-table', ALERTS_STORAGE_KEY, DEFAULT_ALERT_PREFS);
}
