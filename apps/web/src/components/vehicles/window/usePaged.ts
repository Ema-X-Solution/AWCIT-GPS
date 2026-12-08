'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** The shape every list in the device window answers with. */
export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number; totalPages: number }

/**
 * One paged list from the api: the query, the page, and a reload after a write. Every list in the
 * window pages the same way, so the tabs cannot drift apart.
 */
export function usePaged<T>(path: string, query: string, pageSize = 20) {
  const [rows, setRows] = useState<Paged<T> | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (query.trim()) params.set('q', query.trim());
    api<Paged<T>>(`${path}?${params}`)
      .then((r) => { if (alive) { setRows(r); setFailed(false); } })
      .catch(() => { if (alive) { setRows(null); setFailed(true); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [path, query, page, pageSize, tick]);

  return { rows, page, setPage, loading, failed, reload };
}
