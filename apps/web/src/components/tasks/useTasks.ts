'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { PageSize, Vehicle } from '@/lib/types';
import { taskQuery, type Task, type TaskGroup, type TaskStatus } from '@/lib/tasks';
import { vehiclesOnce } from '@/lib/use-vehicles';

/**
 * The tasks screen's state: the rows one page asks for, the two filters, the groups, and the writes.
 *
 * A read carries a generation: the search fires while a page is still loading, and a late answer for
 * an older query must not replace the newer one.
 */
export function useTasks(options: { pageSize?: PageSize; paged?: boolean } = {}) {
  const paged = options.paged ?? false;
  const pageSize = options.pageSize ?? 20;
  const [rows, setRows] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [groups, setGroups] = useState<TaskGroup[]>([]);
  const [vehicles, setVehicles] = useState<{ id: string; name: string }[]>([]);
  const [query, setQuery] = useState('');
  const [settled, setSettled] = useState('');
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => { setSettled(query); setPage(1); }, 250);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    let alive = true;
    vehiclesOnce()
      .then((fleet) => { if (alive) setVehicles(fleet.map((v) => ({ id: v.id, name: v.name }))); })
      .catch(() => { /* the picker stays empty; the table still works */ });
    return () => { alive = false; };
  }, []);

  const loadGroups = useCallback(async () => {
    try { setGroups(await api<TaskGroup[]>('/tasks/groups')); } catch { setGroups([]); }
  }, []);

  const params = useMemo(() => taskQuery({
    q: settled, vehicleIds, statuses,
    ...(paged ? { limit: pageSize, offset: (page - 1) * pageSize } : { limit: 500 }),
  }), [settled, vehicleIds, statuses, paged, pageSize, page]);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    try {
      const answer = await api<{ rows: Task[]; total: number }>(`/tasks?${params}`);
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
  useEffect(() => { void loadGroups(); }, [loadGroups, tick]);

  return {
    rows, total, groups, vehicles, query, setQuery, vehicleIds, setVehicleIds, statuses, setStatuses,
    page, setPage, loading, failed, pageSize,
    refresh: () => setTick((n) => n + 1),
    reloadGroups: loadGroups,
  };
}
