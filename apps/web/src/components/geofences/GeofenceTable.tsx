'use client';
import { useT } from '@/lib/i18n';
import type { Geofence } from '@/lib/types';
import { sortFences, type GeofenceSortKey } from '@/lib/geofence';
import { ChevronIcon, DownloadIcon, GearIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';

interface Props {
  fences: Geofence[];
  query: string;
  onQuery: (q: string) => void;
  onBack: () => void;
  onAdd?: () => void;
  onEdit: (fence: Geofence) => void;
  onDelete: (fence: Geofence) => void;
  onToggleVisible: (fence: Geofence) => void;
  sortKey: GeofenceSortKey;
  sortDir: 'asc' | 'desc';
  onSort: (key: GeofenceSortKey) => void;
}

/**
 * The list the panel's toggle opens: the platform's own columns, the eye and the name sortable,
 * and one row per zone with its colour and its shape.
 */
export function GeofenceTable({ fences, query, onQuery, onBack, onAdd, onEdit, onDelete, onToggleVisible, sortKey, sortDir, onSort }: Props) {
  const t = useT();
  const g = t.geofences;
  const rows = sortFences(fences, sortKey, sortDir);

  const exportCsv = () => {
    const lines = [['name', 'type', 'color', 'visible', 'speed_limit'].join(',')];
    for (const f of rows) lines.push([`"${f.name.replace(/"/g, '""')}"`, f.shape, f.color, String(f.visible), f.speedLimitKmh ?? ''].join(','));
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'geofences.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const arrow = (key: GeofenceSortKey) => (sortKey === key ? (sortDir === 'asc' ? '▲' : '▼') : '');

  return (
    // Above the shell's map, which sits at z-1 over the route frame: this is a whole page, not a panel
    // floating on the map, so without a layer of its own it would be drawn underneath it.
    <div className="relative z-[1100] flex h-full min-h-0 flex-col bg-shell">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
        <nav className="flex min-w-0 items-center gap-1 text-[12px] text-ink-dim">
          <button type="button" onClick={onBack} className="truncate transition hover:text-brand-ink">{g.title}</button>
          <ChevronIcon className="size-3 rotate-180 rtl:rotate-0" />
          <span className="truncate text-ink">{g.list}</span>
        </nav>
        <div className="relative ms-auto h-[34px] w-[260px] shrink-0 overflow-hidden rounded-[20px] border border-[#DDE3E8] bg-[#F3F5F7]">
          <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={g.search} aria-label={g.search}
            className="h-full w-full border-0 bg-[#F3F5F7] ps-[33px] pe-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
        </div>
      </div>

      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
        <button type="button" onClick={exportCsv} aria-label={g.exportList} title={g.exportList}
          className="grid h-[34px] w-[46px] place-items-center rounded-[8px] border border-line text-brand transition hover:bg-shell-2">
          <DownloadIcon className="size-4" />
        </button>
        {onAdd && (
          <button type="button" onClick={onAdd} aria-label={g.add} title={g.add}
            className="grid h-[34px] w-[46px] place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-3.5" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="text-ink-dim">
              <th className="w-10 border-b border-line px-2 py-2"><input type="checkbox" disabled aria-label={g.visible} /></th>
              <th className="border-b border-line px-2 py-2 text-start">
                <button type="button" onClick={() => onSort('visible')} className="flex items-center gap-1">{g.visible}<span className="text-[9px]">{arrow('visible')}</span></button>
              </th>
              <th className="border-b border-line px-2 py-2 text-start">
                <button type="button" onClick={() => onSort('name')} className="flex items-center gap-1">{g.name}<span className="text-[9px]">{arrow('name')}</span></button>
              </th>
              <th className="border-b border-line px-2 py-2 text-start">{g.type}</th>
              <th className="border-b border-line px-2 py-2 text-start">{g.colorColumn}</th>
              <th className="w-24 border-b border-line px-2 py-2" />
              <th className="w-10 border-b border-line px-2 py-2"><GearIcon className="size-4" /></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center">
                  <SearchIcon className="mx-auto mb-2 size-8 text-[#C9D1DC]" />
                  <p className="text-ink-dim">{g.empty}</p>
                </td>
              </tr>
            )}
            {rows.map((f) => (
              <tr key={f.id} className="hover:bg-shell-2">
                <td className="border-b border-line px-2 py-2"><input type="checkbox" aria-label={f.name} /></td>
                <td className="border-b border-line px-2 py-2">
                  <button type="button" role="switch" aria-checked={f.visible} onClick={() => onToggleVisible(f)}
                    aria-label={`${g.visible} ${f.name}`}
                    className={`relative h-[16px] w-[30px] rounded-full transition ${f.visible ? 'bg-brand' : 'bg-[#D9DEE5]'}`}>
                    <span className={`absolute top-[2px] size-[12px] rounded-full bg-white transition ${f.visible ? 'start-[16px]' : 'start-[2px]'}`} />
                  </button>
                </td>
                <td className="border-b border-line px-2 py-2 text-ink">{f.name}</td>
                <td className="border-b border-line px-2 py-2 text-ink-dim">{f.shape === 'circle' ? g.types.circle : g.types.polygon}</td>
                <td className="border-b border-line px-2 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className="size-3 rounded-full ring-1 ring-black/10" style={{ backgroundColor: f.color }} />
                    <span className="text-[11px] text-ink-dim">{f.color}</span>
                  </span>
                </td>
                <td className="border-b border-line px-2 py-2">
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => onEdit(f)} className="rounded-[6px] px-2 py-1 text-[11px] text-brand-ink hover:bg-brand-soft">{g.edit}</button>
                    <button type="button" onClick={() => onDelete(f)} className="rounded-[6px] px-2 py-1 text-[11px] text-danger hover:bg-shell-3">{g.remove}</button>
                  </div>
                </td>
                <td className="border-b border-line px-2 py-2 text-center">
                  <span className="inline-flex items-center gap-1 text-[9px] text-ink-dim" title={g.columns}>
                    <GearIcon className="size-3.5" />{t.nav.soon}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
