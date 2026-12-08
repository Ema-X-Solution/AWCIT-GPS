'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { useDismissable } from '@/lib/use-dismissable';
import { CloseIcon, KebabIcon, PlusIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import type { VehicleGroup } from '@/lib/use-groups';
import { GroupDialog } from './GroupDialog';

interface Device { id: string; name: string; plate: string | null; groupId: string | null }
interface Menu { group: VehicleGroup; top: number; left: number; arrow: number }

/**
 * The groups screen: the two filters and the search, the rows-per-page control, the + that opens
 * «مجموعة السيارات», then one row per group with its device count and the kebab that holds
 * «الاجهزة» / «تعديل» / «حذف».
 */
export function GroupsPage() {
  const t = useT();
  const [groups, setGroups] = useState<VehicleGroup[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<'' | 'with' | 'without'>('');
  const [size, setSize] = useState<'' | 'small' | 'large'>('');
  const [perPage, setPerPage] = useState(20);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<VehicleGroup | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [removing, setRemoving] = useState<VehicleGroup | null>(null);
  const [showing, setShowing] = useState<VehicleGroup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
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
      .catch(() => { if (alive) setGroups([]); })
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
  const pages = Math.max(1, Math.ceil(groups.length / perPage));
  const current = Math.min(page, pages);
  const slice = groups.slice((current - 1) * perPage, current * perPage);

  const openMenu = (group: VehicleGroup, button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const width = 160;
    const left = Math.min(Math.max(8, r.right - width), Math.max(8, window.innerWidth - width - 8));
    setMenu({ group, top: r.bottom + 6, left, arrow: r.left + r.width / 2 - left - 5 });
  };

  const remove = async () => {
    if (!removing) return;
    await api(`/vehicles/groups/${removing.id}`, { method: 'DELETE' });
    setRemoving(null);
    setToast(t.groups.deletedToast);
    refresh();
  };

  const memberDevices = showing ? devices.filter((d) => d.groupId === showing.id) : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center gap-3 px-4 py-2.5 text-[12px] text-ink-dim">
        <Link href="/" className="hover:text-ink">{t.groups.breadcrumb}</Link>
        <span>/</span>
        <span className="text-ink">{t.groups.title}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        <select value={members} onChange={(e) => { setMembers(e.target.value as '' | 'with' | 'without'); setPage(1); }}
          aria-label={t.groups.withDevices}
          className="h-9 w-[132px] rounded-lg bg-shell-2 px-2 text-[12.5px] text-ink outline-none focus:ring-brand">
          <option value="">{t.groups.withDevices}</option>
          <option value="with">{t.groups.withOption}</option>
          <option value="without">{t.groups.withoutOption}</option>
        </select>
        <select value={size} onChange={(e) => { setSize(e.target.value as '' | 'small' | 'large'); setPage(1); }}
          aria-label={t.groups.deviceCount}
          className="h-9 w-[132px] rounded-lg bg-shell-2 px-2 text-[12.5px] text-ink outline-none focus:ring-brand">
          <option value="">{t.groups.deviceCount}</option>
          <option value="small">{t.groups.countZero}</option>
          <option value="large">{t.groups.countMore}</option>
        </select>
        <div className="relative w-[240px]">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.groups.search}
            className="h-9 w-full rounded-lg bg-shell-2 ps-3 pe-8 text-[12.5px] text-ink outline-none placeholder:text-ink-dim focus:ring-brand" />
        </div>

        <div className="ms-auto flex items-center gap-2 text-[12px] text-ink-dim">
          <label className="flex items-center gap-1.5">
            <span>{t.groups.rowsPerPage}</span>
            <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
              aria-label={t.groups.rowsPerPage}
              className="h-8 rounded-lg bg-shell-2 px-1.5 text-[12px] text-ink outline-none focus:ring-brand">
              {[20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span className="tabular-nums text-ink">
            {t.groups.rowsRange(groups.length === 0 ? 0 : (current - 1) * perPage + 1, Math.min(current * perPage, groups.length))}
          </span>
          <button type="button" onClick={() => { setEditing(null); setDialogOpen(true); }} aria-label={t.groups.addTitle}
            className="grid size-11 place-items-center rounded-[10px] bg-brand text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-[1032px] max-w-full table-fixed border-collapse text-[12px] text-ink">
          <colgroup>
            <col className="w-11" />
            <col className="w-[45%]" />
            <col className="w-[47%]" />
            <col className="w-9" />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-shell-2 shadow-[0_1px_0_0_var(--color-line)]">
            <tr className="h-8 text-[11.5px] font-semibold text-ink-dim">
              <th scope="col" className="px-3 text-start">
                <input type="checkbox" checked={allChecked} aria-label={t.groups.selectAll}
                  onChange={() => setSelected(allChecked ? [] : groups.map((g) => g.id))} className="size-4 rounded" />
              </th>
              <th scope="col" className="px-3 text-start">{t.groups.columnTitle}</th>
              <th scope="col" className="px-3 text-start">{t.groups.columnDevices}</th>
              <th scope="col" aria-label={t.menu.options} />
            </tr>
          </thead>
          <tbody>
            {slice.map((group) => (
              <tr key={group.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
                <td className="px-3">
                  <input type="checkbox" checked={selected.includes(group.id)} aria-label={group.name}
                    onChange={() => setSelected((s) => (s.includes(group.id) ? s.filter((x) => x !== group.id) : [...s, group.id]))}
                    className="size-4 rounded" />
                </td>
                <td className="truncate px-3">{group.name}</td>
                <td className="px-3 tabular-nums">{group.memberCount}</td>
                <td className="text-center">
                  <button type="button" aria-label={`${t.menu.options} · ${group.name}`}
                    aria-haspopup="menu" aria-expanded={menu?.group.id === group.id}
                    onClick={(e) => (menu?.group.id === group.id ? setMenu(null) : openMenu(group, e.currentTarget))}
                    className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-3 hover:text-ink">
                    <KebabIcon className="size-3" />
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

        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 py-3 text-[12px] text-ink-dim">
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={current <= 1}
              aria-label="previous" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
            <span className="grid size-6 place-items-center rounded-lg border border-line text-ink">{current}</span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={current >= pages}
              aria-label="next" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
          </div>
        )}
      </div>

      {menu && (
        <div ref={menuBox} role="menu" aria-label={t.menu.options} style={{ top: menu.top, left: menu.left }}
          className="fixed z-[2000] w-40 rounded-[10px] bg-shell p-2 shadow-[0_5px_12px_rgba(0,0,0,0.3)] ring-1 ring-line">
          <span aria-hidden style={{ left: menu.arrow }} className="absolute -top-[5px] size-2.5 rotate-45 bg-shell ring-1 ring-line" />
          <div className="relative flex flex-col">
            <button type="button" role="menuitem" onClick={() => { setShowing(menu.group); setMenu(null); }}
              className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
              {t.groups.menuDevices}
            </button>
            <button type="button" role="menuitem" onClick={() => { setEditing(menu.group); setDialogOpen(true); setMenu(null); }}
              className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
              {t.groups.menuEdit}
            </button>
            <button type="button" role="menuitem" onClick={() => { setRemoving(menu.group); setMenu(null); }}
              className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-red-600 hover:bg-shell-2">
              {t.groups.menuDelete}
            </button>
          </div>
        </div>
      )}

      {removing && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setRemoving(null)}>
          <div role="dialog" aria-modal="true" aria-label={t.groups.confirmTitle} onMouseDown={(e) => e.stopPropagation()}
            className="flex h-[187px] w-[690px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
              <TrashIcon className="size-4 text-red-600" />
              <h2 className="text-[15px] font-bold text-ink">{t.groups.confirmTitle}</h2>
            </div>
            <p className="flex-1 px-5 py-4 text-[13px] text-ink">{t.groups.confirmBody}</p>
            <div className="flex h-[58px] shrink-0 items-center gap-2 border-t border-line px-5">
              <button type="button" onClick={() => setRemoving(null)}
                className="h-[34px] w-[58px] rounded-[8px] border border-line bg-shell text-[13px] font-semibold text-ink hover:bg-shell-2">
                {t.groups.cancel}
              </button>
              <button type="button" onClick={() => void remove()}
                className="h-[34px] w-[58px] rounded-[8px] bg-red-600 text-[13px] font-bold text-white hover:bg-red-700">
                {t.groups.confirmYes}
              </button>
            </div>
          </div>
        </div>
      )}

      {showing && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setShowing(null)}>
          <div role="dialog" aria-modal="true" aria-label={`${showing.name} · ${t.groups.devices}`}
            onMouseDown={(e) => e.stopPropagation()}
            className="flex max-h-[70vh] w-[420px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
              <h2 className="text-[15px] font-bold text-ink">{showing.name}</h2>
              <span className="text-[12px] text-ink-dim">{t.groups.devices}</span>
              <button type="button" onClick={() => setShowing(null)} aria-label={t.common.close}
                className="ms-auto grid size-8 place-items-center rounded-lg border border-line text-ink-dim hover:bg-shell-2 hover:text-ink">
                <CloseIcon className="size-4" />
              </button>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2 text-[12.5px] text-ink">
              {memberDevices.map((d) => (
                <li key={d.id} className="flex h-8 items-center gap-2 rounded-lg px-3 hover:bg-shell-2">
                  <span className="min-w-0 flex-1 truncate">{d.name}</span>
                  {d.plate && <span className="text-[11.5px] tabular-nums text-ink-dim">{d.plate}</span>}
                </li>
              ))}
              {memberDevices.length === 0 && <li className="px-3 py-6 text-center text-ink-dim">{t.groups.noDevices}</li>}
            </ul>
          </div>
        </div>
      )}

      {toast && (
        <div role="status"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[2100] -translate-x-1/2 rounded-[10px] bg-[#00AD5C] px-4 py-2 text-[13px] font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}

      <GroupDialog open={dialogOpen} group={editing} devices={devices} groups={groups}
        onClose={() => setDialogOpen(false)} onSaved={() => { refresh(); setToast(t.groups.savedToast); }} />
    </div>
  );
}
