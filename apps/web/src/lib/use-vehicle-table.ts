'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { apiErrorMessage } from './api-error';
import { ar } from './i18n/locales/ar';
import type { PageSize, TableSortKey, VehicleTableResponse } from './types';
import { VehicleFilter, lastSeenParams } from '@/components/vehicles/filter/vehicleFilter';
import { statusesAt } from './vehicle-status';
import { useNow } from './use-now';
import { onRealtime } from './realtime';

export interface TableRequest {
  filter: VehicleFilter;
  sort: TableSortKey;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: PageSize;
}

/** The query the api takes for one page of the table, built in one place. */
export function tableQuery(request: TableRequest, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (request.filter.states.length) params.set('state', request.filter.states.join(','));
  for (const [key, value] of Object.entries(lastSeenParams(request.filter))) params.set(key, value);
  if (request.filter.group) params.set('groupId', request.filter.group);
  if (request.filter.q) params.set('q', request.filter.q);
  params.set('sort', request.sort);
  params.set('dir', request.dir);
  params.set('page', String(request.page));
  params.set('pageSize', String(request.pageSize));
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}

/**
 * The table from the server, which is where the paging, sorting and filtering happen. The page on
 * screen stays put while the next one loads, so the table never blinks empty between clicks.
 */
export function useVehicleTable(request: TableRequest) {
  const query = tableQuery(request);
  const [data, setData] = useState<VehicleTableResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    api<VehicleTableResponse>(`/vehicles/table?${query}`, { signal: ctrl.signal })
      .then((next) => { setData(next); setError(null); })
      .catch((e: Error) => { if (e.name !== 'AbortError') setError(apiErrorMessage(e, ar)); })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [query, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // The table is a page the server sorted and paged, so it is not in the shared fleet store: it has
  // to read its page again itself when the socket comes back after a real gap, or the rows that
  // changed while it was down stay as they were until someone clicks refresh.
  useEffect(() => onRealtime(() => undefined, (gapMs) => { if (gapMs > 2_000) refresh(); }), [refresh]);

  // The rows are a page the server sorted and paged, so the list itself stays the server's. The one
  // field that changes by the clock rather than by a message - «offline» - is re-read here, on the
  // same thirty-second tick the fleet list uses, instead of re-asking the api for the whole page.
  const now = useNow(30_000);
  const aged = useMemo(() => {
    if (!data) return data;
    const rows = statusesAt(data.rows as unknown as never[], now) as unknown as typeof data.rows;
    return { ...data, rows };
  }, [data, now]);

  return { data: aged, loading, error, refresh };
}
