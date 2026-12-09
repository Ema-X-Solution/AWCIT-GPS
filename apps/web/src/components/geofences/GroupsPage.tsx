'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { useDismissable } from '@/lib/use-dismissable';
import { CloseIcon, KebabIcon, PlusIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import type { Geofence, GeofenceGroup } from '@/lib/types';
import { GroupDialog } from './GroupDialog';

interface Menu { group: GeofenceGroup; top: number; left: number; arrow: number }

/**
 * The zone groups screen, the shape the platform gives it: the breadcrumb, the search and the +,
 * then one row per group with how many zones it holds and the kebab that holds تعديل / حذف.
 */
export function GroupsPage() {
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
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const menuBox = useDismissable<HTMLDivElement>(!!menu, () => setMenu(null));

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([api<GeofenceGroup[]>('/geofences/groups'), api<Geofence[]>('/geofences')])
      .then(([rows, fences]) => { if (!alive) return; setGroups(rows); setZones(fences); })
      .catch(() => { if (alive) setGroups([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tick]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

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
    await api(`/geofences/groups/${removing.id}`, { method: 'DELETE' });
    setRemoving(null);
    setToast(g.groupDeleted);
    refresh();
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center gap-3 px-4 py-2.5 text-[12px] text-ink-dim">
        <Link href="/geofences" className="hover:text-ink">{g.title}</Link>
        <span>/</span>
        <span className="text-ink">{g.groupsTitle}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        <div className="relative w-[240px]">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={g.search}
            aria-label={g.search}
            className="h-9 w-full rounded-lg bg-shell-2 ps-3 pe-8 text-[12.5px] text-ink outline-none placeholder:text-ink-dim focus:ring-brand" />
        </div>

        <button type="button" onClick={() => { setEditing(null); setDialogOpen(true); }} aria-label={g.addGroup} title={g.addGroup}
          className="ms-auto grid size-11 place-items-center rounded-[10px] bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full max-w-full table-fixed border-collapse text-[12px] text-ink">
          <colgroup>
            <col className="w-[60%]" />
            <col className="w-[34%]" />
            <col className="w-9" />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-shell-2 shadow-[0_1px_0_0_var(--color-line)]">
            <tr className="h-8 text-[11.5px] font-semibold text-ink-dim">
              <th scope="col" className="px-3 text-start">{g.groupNameLabel}</th>
              <th scope="col" className="px-3 text-start">{g.groupsColumnZone}</th>
              <th scope="col" aria-label={t.menu.options} />
            </tr>
          </thead>
          <tbody>
            {slice.map((group) => (
              <tr key={group.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
                <td className="truncate px-3">{group.name}</td>
                <td className="px-3 tabular-nums">{group.zoneCount}</td>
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

        {!loading && rows.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-ink-dim">
            <SearchIcon className="size-8" />
            <p className="text-[13px]">{g.groupsEmpty}</p>
          </div>
        )}

        <div className="flex items-center justify-center gap-3 py-3 text-[12px] text-ink-dim">
          <label className="flex items-center gap-1.5">
            <span>{g.groupsRows}</span>
            <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
              aria-label={g.groupsRows}
              className="h-8 rounded-lg bg-shell-2 px-1.5 text-[12px] text-ink outline-none focus:ring-brand">
              {[20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span className="tabular-nums text-ink">
            {g.groupsRange(rows.length === 0 ? 0 : (current - 1) * perPage + 1, Math.min(current * perPage, rows.length))}
          </span>
          <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={current <= 1}
            aria-label="previous" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
          <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={current >= pages}
            aria-label="next" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
        </div>
      </div>

      {menu && (
        <div ref={menuBox} role="menu" aria-label={t.menu.options} style={{ top: menu.top, left: menu.left }}
          className="fixed z-[2000] w-40 rounded-[10px] bg-shell p-2 shadow-[0_5px_12px_rgba(0,0,0,0.3)] ring-1 ring-line">
          <span aria-hidden style={{ left: menu.arrow }} className="absolute -top-[5px] size-2.5 rotate-45 bg-shell ring-1 ring-line" />
          <div className="relative flex flex-col">
            <button type="button" role="menuitem" onClick={() => { setEditing(menu.group); setDialogOpen(true); setMenu(null); }}
              className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
              {g.edit}
            </button>
            <button type="button" role="menuitem" onClick={() => { setRemoving(menu.group); setMenu(null); }}
              className="flex h-[34px] items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-red-600 hover:bg-shell-2">
              <TrashIcon className="size-3.5 text-red-600" />{g.remove}
            </button>
          </div>
        </div>
      )}

      {removing && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setRemoving(null)}>
          <div role="dialog" aria-modal="true" aria-label={g.confirmTitle} onMouseDown={(e) => e.stopPropagation()}
            className="flex h-[187px] w-[690px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
              <TrashIcon className="size-4 text-red-600" />
              <h2 className="text-[15px] font-bold text-ink">{g.confirmTitle}</h2>
              <button type="button" onClick={() => setRemoving(null)} aria-label={t.common.close}
                className="ms-auto grid size-8 place-items-center rounded-lg border border-line text-ink-dim hover:bg-shell-2 hover:text-ink">
                <CloseIcon className="size-4" />
              </button>
            </div>
            <p className="flex-1 px-5 py-4 text-[13px] text-ink">{g.confirmBody}</p>
            <div className="flex h-[58px] shrink-0 items-center gap-2 border-t border-line px-5">
              <button type="button" onClick={() => setRemoving(null)}
                className="h-[34px] w-[58px] rounded-[8px] border border-line bg-shell text-[13px] font-semibold text-ink hover:bg-shell-2">
                {g.cancel}
              </button>
              <button type="button" onClick={() => void remove()}
                className="h-[34px] w-[58px] rounded-[8px] bg-brand text-[13px] font-bold text-white hover:bg-brand-strong">
                {g.confirmYes}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div role="status"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[2100] -translate-x-1/2 rounded-[10px] bg-[#00AD5C] px-4 py-2 text-[13px] font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}

      <GroupDialog open={dialogOpen} group={editing} zones={zones}
        onClose={() => setDialogOpen(false)}
        onSaved={() => { refresh(); setToast(g.groupSaved); }} />
    </div>
  );
}
