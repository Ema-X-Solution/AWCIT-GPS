'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { platformDayKey } from '@awcit/core/browser';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useLang, useT } from '@/lib/i18n';
import { RowMenu } from '@/components/ui/RowMenu';
import { CarIcon, ChevronIcon } from '@/components/ui/icons';
import { useVehicles } from '@/lib/use-vehicles';
import { VehicleDialog } from '../VehicleDialog';
import { vehicleMenuItems } from '../menu/vehicleMenuItems';
// Leaflet reads `window` the moment its module is evaluated, so the follow window is loaded in the
// browser only: imported statically it was pulled into the server render of this route, and every
// request filled the log with "ReferenceError: window is not defined".
const FollowWindow = dynamic(() => import('./FollowWindow').then((m) => m.FollowWindow), { ssr: false });
import { useVehicleFilter } from '@/lib/use-vehicle-filter';
import { useGroups } from '@/lib/use-groups';
import { useTablePrefs } from '@/lib/use-table-prefs';
import { tableQuery, useVehicleTable } from '@/lib/use-vehicle-table';
import type { PageSize, TableSortKey } from '@/lib/types';
import { exportKeys, visibleColumns } from './vehicleColumns';
import { VehiclesTable } from './VehiclesTable';
import { VehiclesTableToolbar } from './VehiclesTableToolbar';
import { TablePagination } from '@/components/ui/TablePagination';
import { TableSettingsDialog } from './TableSettingsDialog';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/api';
import { apiErrorMessage } from '@/lib/api-error';
import { notify } from '@/components/ui/toast';
import type { Vehicle } from '@/lib/types';

/** The table screen: the server pages, sorts and filters; the profile keeps how it looks. */
export function VehiclesTablePage() {
  const t = useT();
  const { lang } = useLang();
  const { filter, setFilter } = useVehicleFilter();
  const { groups } = useGroups(filter);
  const { prefs, ready, save } = useTablePrefs();

  const [sort, setSort] = useState<TableSortKey | null>(null);
  const [dir, setDir] = useState<'asc' | 'desc' | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  /** The row waiting on a confirmation, and the one being removed right now. */
  const [deleting, setDeleting] = useState<Vehicle | null>(null);
  const [removing, setRemoving] = useState(false);
  /** The object form the toolbar's + opens, the same one the map's + opens. */
  const [addOpen, setAddOpen] = useState(false);
  /** The row menu's تعديل opens the same form on that vehicle, with its data loaded. */
  const [editId, setEditId] = useState<string | null>(null);
  /** The row menu's إتبع opens the platform's small floating map over this screen. */
  const [followId, setFollowId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState(filter.q);
  const router = useRouter();
  const { vehicles } = useVehicles();
  /** The vehicle whose device window is open. */
  const followVehicle = followId ? vehicles.find((v) => v.id === followId) ?? null : null;

  // A choice made on this screen wins; otherwise the saved preference decides.
  const sortKey = sort ?? prefs.sort;
  const dirKey = dir ?? prefs.dir;
  const size = pageSize ?? prefs.pageSize;
  const columns = visibleColumns(prefs.columns);

  const { data, loading, refresh } = useVehicleTable({ filter, sort: sortKey, dir: dirKey, page, pageSize: size });

  // Back to the first page whenever what the table shows changes under it.
  const filterKey = `${filter.states.join()}|${filter.online}|${filter.offline}|${filter.group}|${filter.q}`;
  useEffect(() => { setPage(1); }, [filterKey, sortKey, dirKey, size]);

  // The search box writes the filter after a pause, so typing does not fire a request per key.
  const filterRef = useRef(filter);
  filterRef.current = filter;
  useEffect(() => {
    const id = setTimeout(() => {
      if (search !== filterRef.current.q) setFilter({ ...filterRef.current, q: search });
    }, 350);
    return () => clearTimeout(id);
  }, [search, setFilter]);

  const onSort = useCallback((key: TableSortKey) => {
    setSort((current) => {
      const active = (current ?? prefs.sort) === key;
      setDir(active ? ((dir ?? prefs.dir) === 'asc' ? 'desc' : 'asc') : 'asc');
      return key;
    });
  }, [dir, prefs.dir, prefs.sort]);

  const onHide = useCallback((key: string) => {
    const next = prefs.columns.filter((k) => k !== key);
    save({ ...prefs, columns: next.length ? next : prefs.columns });
  }, [prefs, save]);

  const onExport = useCallback(async () => {
    setExporting(true);
    try {
      const query = tableQuery({ filter, sort: sortKey, dir: dirKey, page: 1, pageSize: size },
        { columns: exportKeys(prefs.columns).join(','), lang: lang === 'ar' ? 'ar' : 'en' });
      // The session cookie travels with the request on its own.
      const res = await fetch(`/api/vehicles/export.csv?${query}`);
      if (!res.ok) throw new Error(await res.text());
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      // The server names this file on the platform's clock; the browser used to rename it to UTC's day.
      link.download = `vehicles-${platformDayKey(new Date())}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }, [prefs.columns, dirKey, filter, lang, size, sortKey]);

  /**
   * One delete, the same call the API exposes. A refusal arrives as a sentence (a car with a device
   * or tasks cannot go) and is shown as it came, so the operator reads what to detach first.
   */
  const removeVehicle = useCallback(async () => {
    if (!deleting) return;
    setRemoving(true);
    try {
      await api(`/vehicles/${deleting.id}`, { method: 'DELETE' });
      notify.success(t.list.deleted);
      setDeleting(null);
      void refresh();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    } finally {
      setRemoving(false);
    }
  }, [deleting, refresh, t]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      {/* The screen's own head, the same 48px strip the drivers screen wears: the icon and the name
          the sidebar gives it, closed by the platform's hairline, so the toolbar starts where it does
          on every other table. */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <CarIcon className="size-3.5 shrink-0 text-brand" />
        <h1 className="text-[14px] font-semibold text-ink">{t.nav.vehicles}</h1>
        {/* The map is still the home screen and the sidebar's «السيارات» opens it. This is the way
            back for someone who arrived here from the map's vehicle panel: the same button the old
            list page carried, so folding that page into the table takes nothing away. */}
        <Link href="/" title={t.list.backToMap} aria-label={t.list.backToMap}
          className="ms-auto flex items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 py-2 text-[12px] font-semibold text-ink transition hover:bg-shell-2">
          <ChevronIcon className="size-3.5 rotate-180 rtl:rotate-0" />{t.list.backToMap}
        </Link>
      </div>

      <VehiclesTableToolbar filter={filter} onFilter={setFilter} groups={groups} query={search} onQuery={setSearch}
        onAdd={() => setAddOpen(true)} />

      <VehiclesTable rows={data?.rows ?? []} columns={columns} sort={sortKey} dir={dirKey} onSort={onSort} onHide={onHide}
        loading={loading || !ready} onOpenSettings={() => setColumnsOpen(true)} onClearFilter={() => setFilter({ ...filter, states: [], online: null, offline: null, group: null, q: '' })}
        renderMenu={(row) => {
          const vehicle = vehicles.find((v) => v.id === row.id);
          if (!vehicle) return null;
          return (
            <RowMenu label={t.menu.options} soonLabel={t.nav.soon}
              triggerClassName="grid h-3 w-3 place-items-center text-[#30313d] hover:text-[#0aa5ca]"
              iconClassName="size-3"
              items={vehicleMenuItems(vehicle, t, {
                onEdit: (id) => setEditId(id),
                onFollow: (id) => setFollowId(id),
                onAlerts: () => router.push('/alerts'),
                onDelete: (id) => setDeleting(vehicles.find((v) => v.id === id) ?? null),
              })} />
          );
        }} />

      <TablePagination page={data?.page ?? page} totalPages={data?.totalPages ?? 1} total={data?.total ?? 0} pageSize={size}
        onPage={setPage} onPageSize={(next) => { setPageSize(next); save({ ...prefs, pageSize: next }); }} />

      {followId && followVehicle && <FollowWindow vehicle={followVehicle} onClose={() => setFollowId(null)} />}

      <VehicleDialog open={addOpen || !!editId} vehicle={editId ? vehicles.find((v) => v.id === editId) ?? null : null}
        onClose={() => { setAddOpen(false); setEditId(null); }}
        onSaved={() => { setAddOpen(false); setEditId(null); void refresh(); }} />


      <Modal open={Boolean(deleting)} title={t.list.deleteTitle} closeLabel={t.common.close} onClose={() => setDeleting(null)}>
        <p className="text-[13px] leading-6 text-ink-dim">{deleting ? t.list.deleteBody(deleting.name) : ''}</p>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => setDeleting(null)}
            className="flex-1 rounded-lg bg-shell-2 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3">{t.common.cancel}</button>
          <button type="button" disabled={removing} onClick={() => void removeVehicle()}
            className="flex-1 rounded-lg bg-danger py-2 text-[12.5px] font-bold text-white transition hover:opacity-90 disabled:opacity-60">{t.list.deleteAction}</button>
        </div>
      </Modal>

      <TableSettingsDialog open={columnsOpen} prefs={prefs} onClose={() => setColumnsOpen(false)}
        onSave={(next) => { save(next); setSort(next.sort); setDir(next.dir); setPageSize(next.pageSize); setColumnsOpen(false); }} />
    </div>
  );
}
