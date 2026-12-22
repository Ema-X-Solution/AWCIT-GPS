'use client';
import Link from 'next/link';
import { LoadError } from '@/components/ui/LoadError';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { SkeletonBar } from '@/components/ui/Skeleton';
import { TablePagination } from '@/components/ui/TablePagination';
import { CloseIcon, PlusIcon, TrashIcon } from '@/components/ui/icons';
import { timeAgo } from '@/lib/format';
import type { PageSize } from '@/lib/types';
import { GroupDialog } from './GroupDialog';
import { useVehicleGroups } from './useVehicleGroups';

/**
 * The groups screen, drawn like the vehicles table it sits next to: the title bar with the count and
 * the add button, the toolbar under it, then one table in a rounded card with the pagination as its
 * footer.
 *
 * What this screen decides is not the membership alone: each group carries «الجهة/الشركة» and the
 * switch that sends its vehicles to PB. The switch is one tap and saves immediately - a group is
 * turned on to try it and off again the moment it looks wrong, so a save button in between would only
 * add a way to forget.
 */
export function GroupsPage() {
  const {
    failed, t, groups, devices, query, setQuery,
    members, setMembers, size, setSize, page, setPage, pageSize, setPageSize,
    selected, setSelected, editing, setEditing, dialogOpen, setDialogOpen,
    removing, setRemoving, showing, setShowing, toast, setToast, loading, refresh,
    allChecked, pages, current, slice, remove, memberDevices,
    toggleForwarding, savingId,
  } = useVehicleGroups();

  const menuItems = (group: (typeof groups)[number]): MenuAction[] => [
    { key: 'devices', label: t.groups.menuDevices, onSelect: () => setShowing(group) },
    { key: 'edit', label: t.groups.menuEdit, icon: 'edit', onSelect: () => { setEditing(group); setDialogOpen(true); } },
    { key: 'delete', label: t.groups.menuDelete, onSelect: () => setRemoving(group) },
  ];

  return (
    <div className="mx-auto h-full max-w-6xl overflow-y-auto p-4">
      {failed && <LoadError />}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{t.groups.title}</h1>
        {/* A real zero is not the same as "not loaded yet". */}
        <span className="rounded-full bg-shell px-2 py-0.5 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">
          {loading ? t.common.loading : t.groups.count(groups.length)}
        </span>
        <button type="button" onClick={() => { setEditing(null); setDialogOpen(true); }}
          className="ms-auto flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />{t.groups.add}
        </button>
        <Link href="/vehicles"
          className="flex items-center gap-1.5 rounded-xl bg-shell px-3 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-2">
          {t.groups.backToVehicles}
        </Link>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.groups.search}
          className="min-w-0 flex-1 rounded-xl bg-shell px-3 py-2 text-[13px] text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand sm:max-w-xs" />
        <select value={members} onChange={(e) => { setMembers(e.target.value as '' | 'with' | 'without'); setPage(1); }}
          aria-label={t.groups.withDevices}
          className="h-[38px] rounded-xl bg-shell px-3 text-[12.5px] text-ink outline-none ring-1 ring-line focus:ring-brand">
          <option value="">{t.groups.withDevices}</option>
          <option value="with">{t.groups.withOption}</option>
          <option value="without">{t.groups.withoutOption}</option>
        </select>
        <select value={size} onChange={(e) => { setSize(e.target.value as '' | 'small' | 'large'); setPage(1); }}
          aria-label={t.groups.deviceCount}
          className="h-[38px] rounded-xl bg-shell px-3 text-[12.5px] text-ink outline-none ring-1 ring-line focus:ring-brand">
          <option value="">{t.groups.deviceCount}</option>
          <option value="small">{t.groups.countZero}</option>
          <option value="large">{t.groups.countMore}</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl bg-shell ring-1 ring-line">
        {loading ? (
          <div className="divide-y divide-line" aria-hidden>
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                <SkeletonBar className="w-1/4" />
                <SkeletonBar className="w-1/6" />
                <SkeletonBar className="ms-auto w-1/5" />
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <p className="p-10 text-center text-sm text-ink-dim">{t.groups.empty}</p>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="bg-shell-2 text-[11.5px] font-semibold text-ink-dim">
                <th className="w-10 px-3 py-2.5">
                  <input type="checkbox" checked={allChecked} aria-label={t.groups.selectAll}
                    onChange={() => setSelected(allChecked ? [] : groups.map((g) => g.id))} className="size-4 rounded" />
                </th>
                <th className="px-3 py-2.5 text-start">{t.groups.columnTitle}</th>
                <th className="px-3 py-2.5 text-start">{t.groups.columnEntity}</th>
                <th className="px-3 py-2.5 text-start">{t.groups.columnDevices}</th>
                <th className="px-3 py-2.5 text-start">{t.groups.forwarding}</th>
                <th className="px-3 py-2.5 text-start">{t.groups.columnUpdated}</th>
                <th className="w-9 px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {slice.map((group) => (
                <tr key={group.id} className="transition hover:bg-shell-2">
                  <td className="px-3 py-2.5">
                    <input type="checkbox" checked={selected.includes(group.id)} aria-label={group.name}
                      onChange={() => setSelected((s) => (s.includes(group.id) ? s.filter((x) => x !== group.id) : [...s, group.id]))}
                      className="size-4 rounded" />
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="font-bold text-ink">{group.name}</span>
                  </td>
                  <td className="px-3 py-2.5 text-ink-dim"><span dir="auto">{group.entity ?? '—'}</span></td>
                  <td className="px-3 py-2.5 tabular-nums text-ink-dim">{group.memberCount}</td>
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2">
                      <button type="button" role="switch" aria-checked={group.electronEnabled}
                        aria-label={`${t.groups.forwarding} · ${group.name}`}
                        disabled={savingId === group.id}
                        onClick={() => void toggleForwarding(group)}
                        className={`relative inline-flex h-[18px] w-[34px] shrink-0 items-center rounded-full transition disabled:opacity-50 ${group.electronEnabled ? 'bg-[#00AD5C]' : 'bg-shell-3'}`}>
                        {/* Logical `start`, so the knob sits on the right in Arabic and on the left in
                            English without a second rule. */}
                        <span aria-hidden
                          className={`absolute top-[2px] size-[14px] rounded-full bg-white shadow-sm transition-all ${group.electronEnabled ? 'start-[18px]' : 'start-[2px]'}`} />
                      </button>
                      <span className={`text-[11.5px] ${group.electronEnabled ? 'text-[#00AD5C]' : 'text-ink-dim'}`}>
                        {group.electronEnabled ? t.groups.forwardingOn : t.groups.forwardingOff}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-ink-dim">{timeAgo(group.updatedAt ?? null, t)}</td>
                  <td className="px-2 py-1.5">
                    <RowMenu label={t.menu.options} soonLabel={t.nav.soon} items={menuItems(group)} className="ms-auto" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <TablePagination page={current} totalPages={pages} total={groups.length} pageSize={pageSize as PageSize}
        onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />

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
