'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLang, useT } from '@/lib/i18n';
import { getToken } from '@/lib/auth';
import { MapIcon } from '@/components/ui/icons';
import { RowMenu } from '@/components/ui/RowMenu';
import { useVehicles } from '@/lib/use-vehicles';
import { vehicleMenuItems } from '../menu/vehicleMenuItems';
import { VehicleWindow } from '../window/VehicleWindow';
import { useVehicleFilter } from '@/lib/use-vehicle-filter';
import { useGroups } from '@/lib/use-groups';
import { useTablePrefs } from '@/lib/use-table-prefs';
import { tableQuery, useVehicleTable } from '@/lib/use-vehicle-table';
import type { PageSize, TableSortKey } from '@/lib/types';
import { exportKeys, visibleColumns } from './vehicleColumns';
import { VehiclesTable } from './VehiclesTable';
import { VehiclesTableToolbar } from './VehiclesTableToolbar';
import { TablePagination } from './TablePagination';
import { TableSettingsDialog } from './TableSettingsDialog';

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
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState(filter.q);
  const router = useRouter();
  const { vehicles } = useVehicles();
  /** The vehicle whose device window is open. */
  const [windowId, setWindowId] = useState<string | null>(null);
  const windowVehicle = windowId ? vehicles.find((v) => v.id === windowId) ?? null : null;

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
      const token = getToken();
      const res = await fetch(`/api/vehicles/export.csv?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(await res.text());
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `vehicles-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }, [prefs.columns, dirKey, filter, lang, size, sortKey]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-bold text-ink">{t.table.title}</h1>
        <Link href="/" className="flex h-9 items-center gap-1.5 rounded-lg bg-shell px-3 text-[12px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-2">
          <MapIcon className="size-3.5 text-ink-dim" />{t.table.back}
        </Link>
      </div>

      <VehiclesTableToolbar filter={filter} onFilter={setFilter} groups={groups} query={search} onQuery={setSearch}
        onRefresh={refresh} onExport={() => void onExport()} onOpenSettings={() => setColumnsOpen(true)} exporting={exporting} />

      <VehiclesTable rows={data?.rows ?? []} columns={columns} sort={sortKey} dir={dirKey} onSort={onSort} onHide={onHide}
        loading={loading || !ready} onOpenSettings={() => setColumnsOpen(true)} onClearFilter={() => setFilter({ ...filter, states: [], online: null, offline: null, group: null, q: '' })}
        renderMenu={(row) => {
          const vehicle = vehicles.find((v) => v.id === row.id);
          if (!vehicle) return null;
          return (
            <RowMenu label={t.menu.options} soonLabel={t.nav.soon}
              items={vehicleMenuItems(vehicle, t, {
                onEdit: (id) => setWindowId(id),
                onFollow: (id) => router.push(`/?follow=${id}`),
                onAlerts: (id) => router.push(`/alerts?vehicle=${id}`),
              })} />
          );
        }} />

      <TablePagination page={data?.page ?? page} totalPages={data?.totalPages ?? 1} total={data?.total ?? 0} pageSize={size}
        onPage={setPage} onPageSize={(next) => { setPageSize(next); save({ ...prefs, pageSize: next }); }} />

      {windowVehicle && (
        <VehicleWindow vehicle={windowVehicle} initialTab="advanced" onClose={() => setWindowId(null)}
          onLocate={() => router.push(`/?follow=${windowVehicle.id}`)} />
      )}

      <TableSettingsDialog open={columnsOpen} prefs={prefs} onClose={() => setColumnsOpen(false)}
        onSave={(next) => { save(next); setSort(next.sort); setDir(next.dir); setPageSize(next.pageSize); setColumnsOpen(false); }} />
    </div>
  );
}
