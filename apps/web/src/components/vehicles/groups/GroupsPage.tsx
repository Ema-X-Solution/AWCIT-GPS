'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { ChevronIcon, GearIcon, PencilIcon, PlusIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import type { VehicleGroup } from '@/lib/use-groups';
import { GroupDialog } from './GroupDialog';

interface Device { id: string; name: string; groupId: string | null }

/**
 * The groups screen: the breadcrumb, the + that opens «مجموعة السيارات», the search and the two
 * filters, then one row per group with its device count and the two row actions.
 */
export function GroupsPage() {
  const t = useT();
  const [groups, setGroups] = useState<VehicleGroup[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<'' | 'with' | 'without'>('');
  const [size, setSize] = useState<'' | 'small' | 'large'>('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<VehicleGroup | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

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
      .then(([rows, fleet]) => { if (alive) { setGroups(rows); setDevices(fleet.map((v) => ({ id: v.id, name: v.name, groupId: v.groupId }))); } })
      .catch(() => { if (alive) setGroups([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [params, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const allChecked = groups.length > 0 && groups.every((g) => selected.includes(g.id));

  const remove = async (group: VehicleGroup) => {
    if (!window.confirm(`${t.groups.deleteTitle}: ${group.name}`)) return;
    await api(`/vehicles/groups/${group.id}`, { method: 'DELETE' });
    refresh();
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center gap-3 px-4 py-2.5 text-[12px] text-ink-dim">
        <Link href="/" className="hover:text-ink">{t.groups.breadcrumb}</Link>
        <span>/</span>
        <span className="text-ink">{t.groups.title}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        <button type="button" onClick={() => { setEditing(null); setDialogOpen(true); }} aria-label={t.groups.addTitle}
          className="grid size-9 place-items-center rounded-lg bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />
        </button>
        <div className="relative ms-auto w-[240px]">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.groups.search}
            className="h-9 w-full rounded-lg bg-shell-2 ps-3 pe-8 text-[12.5px] text-ink outline-none placeholder:text-ink-dim focus:ring-brand" />
        </div>
        <select value={members} onChange={(e) => setMembers(e.target.value as '' | 'with' | 'without')} aria-label={t.groups.withDevices}
          className="h-9 rounded-lg bg-shell-2 px-2 text-[12.5px] text-ink outline-none focus:ring-brand">
          <option value="">{t.groups.withDevices}</option>
          <option value="with">{t.groups.withOption}</option>
          <option value="without">{t.groups.withoutOption}</option>
        </select>
        <select value={size} onChange={(e) => setSize(e.target.value as '' | 'small' | 'large')} aria-label={t.groups.deviceCount}
          className="h-9 rounded-lg bg-shell-2 px-2 text-[12.5px] text-ink outline-none focus:ring-brand">
          <option value="">{t.groups.deviceCount}</option>
          <option value="small">{t.groups.countZero}</option>
          <option value="large">{t.groups.countMore}</option>
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12.5px] text-ink">
          <thead className="sticky top-0 z-10 bg-shell-2 shadow-[0_1px_0_0_var(--color-line)]">
            <tr className="text-[11.5px] font-semibold text-ink-dim">
              <th scope="col" className="w-9 px-2 py-2">
                <button type="button" onClick={refresh} aria-label={t.table.refresh} title={t.table.refresh}
                  className="grid size-6 place-items-center rounded-lg hover:bg-shell-3 hover:text-ink">
                  <GearIcon className="size-3.5" />
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-start">
                <span className="inline-flex items-center gap-1">
                  <input type="checkbox" checked={allChecked} aria-label={t.groups.selectAll}
                    onChange={() => setSelected(allChecked ? [] : groups.map((g) => g.id))} className="size-[14px] rounded" />
                </span>
              </th>
              <th scope="col" className="px-3 py-2 text-start">{t.groups.columnTitle} <span aria-hidden className="text-[9px]">⇅</span></th>
              <th scope="col" className="px-3 py-2 text-start">{t.groups.columnDevices} <span aria-hidden className="text-[9px]">⇅</span></th>
              <th scope="col" className="w-12 px-2 py-2" aria-label={t.menu.edit} />
              <th scope="col" className="w-12 px-2 py-2" aria-label={t.groups.deleteTitle} />
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.id} className="border-b border-line hover:bg-shell-2">
                <td className="px-2 py-2 text-ink-dim"><ChevronIcon className="size-3.5 rotate-90 rtl:-rotate-90" /></td>
                <td className="px-3 py-2">
                  <input type="checkbox" checked={selected.includes(group.id)} aria-label={group.name}
                    onChange={() => setSelected((s) => (s.includes(group.id) ? s.filter((x) => x !== group.id) : [...s, group.id]))}
                    className="size-[14px] rounded" />
                </td>
                <td className="px-3 py-2">{group.name}</td>
                <td className="px-3 py-2 tabular-nums">{group.memberCount}</td>
                <td className="px-2 py-2">
                  <button type="button" onClick={() => { setEditing(group); setDialogOpen(true); }} aria-label={t.menu.edit} title={t.menu.edit}
                    className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-3 hover:text-ink">
                    <PencilIcon className="size-3.5" />
                  </button>
                </td>
                <td className="px-2 py-2">
                  <button type="button" onClick={() => void remove(group)} aria-label={t.groups.deleteTitle} title={t.groups.deleteTitle}
                    className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-3 hover:text-red-600">
                    <TrashIcon className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && groups.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-ink-dim">
            <SearchIcon className="size-8" />
            <p className="text-[13px]">{t.groups.empty}</p>
          </div>
        )}
      </div>

      <GroupDialog open={dialogOpen} group={editing} devices={devices} groups={groups}
        onClose={() => setDialogOpen(false)} onSaved={refresh} />
    </div>
  );
}
