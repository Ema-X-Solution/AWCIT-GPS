'use client';
import { useState } from 'react';
import { LoadError } from '@/components/ui/LoadError';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { TablePagination } from '@/components/ui/TablePagination';
import { CloseIcon, FolderIcon, TrashIcon } from '@/components/ui/icons';
import { PlusGlyph, SearchGlyph } from '@/components/ui/glyphs';
import { timeAgo } from '@/lib/format';
import type { PageSize } from '@/lib/types';
import { GroupDialog } from './GroupDialog';
import { useVehicleGroups } from './useVehicleGroups';

/**
 * «المجموعات», drawn exactly like «السائقين» and the vehicles table: the 48px head strip with the
 * icon and the title, the toolbar with the search box, the filters and the +, then one table whose
 * header, row height and cell padding are the platform's own, with the pagination as the footer
 * outside the scrolling area.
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
    editing, setEditing, dialogOpen, setDialogOpen,
    removing, setRemoving, showing, setShowing, toast, setToast, loading, refresh,
    pages, current, slice, remove, memberDevices,
    toggleForwarding, savingId,
  } = useVehicleGroups();
  const [forwardingOnly, setForwardingOnly] = useState<'' | 'on' | 'off'>('');

  const menuItems = (group: (typeof groups)[number]): MenuAction[] => [
    { key: 'devices', label: t.groups.menuDevices, onSelect: () => setShowing(group) },
    { key: 'edit', label: t.groups.menuEdit, icon: 'edit', onSelect: () => { setEditing(group); setDialogOpen(true); } },
    { key: 'delete', label: t.groups.menuDelete, onSelect: () => setRemoving(group) },
  ];

  const shown = forwardingOnly === ''
    ? slice
    : slice.filter((g) => (forwardingOnly === 'on' ? g.electronEnabled : !g.electronEnabled));

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      {failed && <LoadError />}

      {/* The screen's head, drawn where the reference draws it: its icon and «المجموعات» at the
          card's start on a 48px strip, closed by the platform's hairline. */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <FolderIcon className="size-3.5 shrink-0 text-brand" />
        <h1 className="text-[14px] font-semibold text-ink">{t.groups.title}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
        <div className="relative h-[34px] w-[250px] shrink-0 max-sm:order-first max-sm:w-full">
          <SearchGlyph className="pointer-events-none absolute start-[11px] top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.groups.search}
            aria-label={t.groups.search}
            className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-[30px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        <select value={members} onChange={(e) => { setMembers(e.target.value as '' | 'with' | 'without'); setPage(1); }}
          aria-label={t.groups.withDevices}
          className={`flex h-[34px] w-[170px] shrink-0 appearance-none items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 text-[12px] font-medium outline-none ${members ? 'text-ink' : 'text-muted'}`}>
          <option value="">{t.groups.withDevices}</option>
          <option value="with">{t.groups.withOption}</option>
          <option value="without">{t.groups.withoutOption}</option>
        </select>
        <select value={size} onChange={(e) => { setSize(e.target.value as '' | 'small' | 'large'); setPage(1); }}
          aria-label={t.groups.deviceCount}
          className={`flex h-[34px] w-[170px] shrink-0 appearance-none items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 text-[12px] font-medium outline-none ${size ? 'text-ink' : 'text-muted'}`}>
          <option value="">{t.groups.deviceCount}</option>
          <option value="small">{t.groups.countZero}</option>
          <option value="large">{t.groups.countMore}</option>
        </select>
        <select value={forwardingOnly} onChange={(e) => { setForwardingOnly(e.target.value as '' | 'on' | 'off'); setPage(1); }}
          aria-label={t.groups.forwarding}
          className={`flex h-[34px] w-[170px] shrink-0 appearance-none items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 text-[12px] font-medium outline-none ${forwardingOnly ? 'text-ink' : 'text-muted'}`}>
          <option value="">{t.groups.forwarding}</option>
          <option value="on">{t.groups.forwardingOn}</option>
          <option value="off">{t.groups.forwardingOff}</option>
        </select>
        <button type="button" onClick={() => { setEditing(null); setDialogOpen(true); }} aria-label={t.groups.add}
          data-testid="group-add"
          className="ms-auto grid h-[34px] w-[52px] shrink-0 place-items-center rounded-lg bg-[#0aa5ca] text-white transition hover:bg-[#0a94b8]">
          <PlusGlyph className="size-[14px]" />
        </button>
      </div>

      <div className="min-w-0 flex-1 overflow-auto bg-shell">
        <table className="w-full min-w-max border-collapse border-b border-line bg-shell text-[12px] text-[#30313d]">
          <thead className="sticky top-0 z-10">
            <tr>
              <th scope="col" className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                <span className="flex w-full items-center gap-1 leading-[18px]"><span className="truncate">{t.groups.columnTitle}</span></span>
              </th>
              <th scope="col" className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                <span className="flex w-full items-center gap-1 leading-[18px]"><span className="truncate">{t.groups.columnEntity}</span></span>
              </th>
              <th scope="col" className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                <span className="flex w-full items-center gap-1 leading-[18px]"><span className="truncate">{t.groups.columnDevices}</span></span>
              </th>
              <th scope="col" className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                <span className="flex w-full items-center gap-1 leading-[18px]"><span className="truncate">{t.groups.forwarding}</span></span>
              </th>
              <th scope="col" className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                <span className="flex w-full items-center gap-1 leading-[18px]"><span className="truncate">{t.groups.columnUpdated}</span></span>
              </th>
              <th scope="col" className="w-9 border-y border-line bg-shell px-3 py-2 text-center" />
            </tr>
          </thead>
          <tbody>
            {loading && <TableSkeleton columns={5} />}
            {!loading && shown.map((group) => (
              <tr key={group.id} data-testid={`group-row-${group.id}`} className="h-[31px] transition hover:bg-row-hover">
                <td className="whitespace-nowrap px-1 py-2 align-middle leading-[15px] pl-4">{group.name}</td>
                <td className="whitespace-nowrap px-1 py-2 align-middle leading-[15px]">
                  <span dir="auto">{group.entity ?? '—'}</span>
                </td>
                <td className="whitespace-nowrap px-1 py-2 align-middle leading-[15px] tabular-nums">{group.memberCount}</td>
                <td className="px-1 py-2 align-middle leading-[15px]">
                  <span className="flex items-center gap-1.5">
                    <button type="button" role="switch" aria-checked={group.electronEnabled}
                      aria-label={`${t.groups.forwarding} · ${group.name}`}
                      disabled={savingId === group.id}
                      onClick={() => void toggleForwarding(group)}
                      className={`relative inline-flex h-[16px] w-[30px] shrink-0 items-center rounded-full transition disabled:opacity-50 ${group.electronEnabled ? 'bg-[#00AD5C]' : 'bg-shell-3'}`}>
                      {/* Logical `start`, so the knob sits on the right in Arabic and on the left in
                          English without a second rule. */}
                      <span aria-hidden
                        className={`absolute top-[2px] size-[12px] rounded-full bg-white shadow-sm transition-all ${group.electronEnabled ? 'start-[16px]' : 'start-[2px]'}`} />
                    </button>
                    {/* On is a green pill, off is a grey one: the word alone reads as a label, the pill
                        reads as a state, and a grey one says "closed" before anyone reads it. */}
                    <span className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                      group.electronEnabled ? 'bg-[#00AD5C]/12 text-[#00AD5C]' : 'bg-shell-3 text-ink-dim'}`}>
                      {group.electronEnabled ? t.groups.forwardingOn : t.groups.forwardingOff}
                    </span>
                  </span>
                </td>
                <td className="whitespace-nowrap px-1 py-2 align-middle leading-[15px] text-muted">{timeAgo(group.updatedAt ?? null, t)}</td>
                <td className="w-9 px-3 py-2 text-center leading-[15px]">
                  <RowMenu label={t.menu.options} soonLabel={t.nav.soon} items={menuItems(group)}
                    triggerClassName="inline-grid place-items-center text-[#30313d] transition hover:text-[#0aa5ca]"
                    iconClassName="size-3" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && shown.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center" data-testid="groups-empty">
            <p className="text-[13px] font-semibold text-ink">{t.groups.empty}</p>
            {(query !== '' || members !== '' || size !== '' || forwardingOnly !== '') && (
              <button type="button" onClick={() => { setQuery(''); setMembers(''); setSize(''); setForwardingOnly(''); setPage(1); }}
                className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">
                {t.table.clearFilter}
              </button>
            )}
          </div>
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
