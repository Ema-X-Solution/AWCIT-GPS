'use client';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { CloseIcon, FenceIcon, SearchIcon } from '@/components/ui/icons';
import type { Geofence, GeofenceGroup } from '@/lib/types';

interface Props {
  open: boolean;
  /** The group being renamed, or null when a new one is being made. */
  group: GeofenceGroup | null;
  zones: Geofence[];
  onClose: () => void;
  onSaved: (group: GeofenceGroup) => void;
}

/**
 * «الحدود الجغرافية»: the group dialog the platform opens from the zone form's "+" and from the
 * groups page, to its measurements: one name field, then the zones in a bordered box with the
 * search and the two select links, then cancel and save.
 */
export function GroupDialog({ open, group, zones, onClose, onSaved }: Props) {
  const t = useT();
  const g = t.geofences;
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? '');
    setPicked(group?.zoneIds ?? []);
    setQuery('');
    setError('');
  }, [open, group]);

  const shown = useMemo(() => zones.filter((z) => z.name.includes(query.trim())), [zones, query]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const saved = group
        ? await api<GeofenceGroup>(`/geofences/groups/${group.id}`, { method: 'PATCH', body: JSON.stringify({ name }) })
        : await api<GeofenceGroup>('/geofences/groups', { method: 'POST', body: JSON.stringify({ name, geofenceIds: picked }) });
      if (group) await api(`/geofences/groups/${group.id}/zones`, { method: 'PUT', body: JSON.stringify({ geofenceIds: picked }) });
      onSaved(saved);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000] bg-navy-950/55" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={g.groupTitle} onMouseDown={(e) => e.stopPropagation()}
        className="absolute left-1/2 top-[28px] flex h-[367px] w-[690px] max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
          <FenceIcon className="size-4 shrink-0 text-brand" />
          <h2 className="text-[15px] font-bold text-ink">{g.groupTitle}</h2>
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-lg border border-line text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
          <label className="block">
            <span className="mb-1 block text-[12.5px] text-ink-dim">{g.groupNameLabel}</span>
            <span className="relative block">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={g.groupNamePlaceholder}
                className="h-[30px] w-full rounded-[10px] border border-line bg-shell ps-2.5 pe-8 text-[12px] text-ink outline-none focus:ring-brand" />
              {name !== '' && (
                <button type="button" onClick={() => setName('')} aria-label={g.clearGroup}
                  className="absolute end-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink">
                  <CloseIcon className="size-3.5" />
                </button>
              )}
            </span>
          </label>

          <div>
            <span className="mb-1 block text-[12.5px] text-ink-dim">{g.groupZones}</span>
            <div className="rounded-xl border border-line">
              <div className="flex items-center gap-3 border-b border-line px-3 py-2">
                <div className="relative w-[212px]">
                  <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={g.groupSearch}
                    aria-label={g.groupSearch}
                    className="h-[30px] w-full rounded-[10px] bg-shell-2 ps-2.5 pe-7 text-[12px] text-ink outline-none focus:ring-brand" />
                </div>
                <div className="ms-auto flex items-center gap-3 text-[12px] text-brand">
                  <button type="button" onClick={() => setPicked([...new Set([...picked, ...shown.map((z) => z.id)])])}>{g.groupSelectAll}</button>
                  <span className="text-line">|</span>
                  <button type="button" onClick={() => setPicked(picked.filter((id) => !shown.some((z) => z.id === id)))}>{g.groupClearAll}</button>
                </div>
              </div>

              <div className="grid max-h-[120px] grid-cols-2 gap-x-3 gap-y-1 overflow-y-auto px-3 py-2">
                {shown.map((z) => (
                  <label key={z.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-[12px] text-ink hover:bg-shell-2">
                    <input type="checkbox" checked={picked.includes(z.id)} onChange={() => toggle(z.id)} className="size-[14px] shrink-0 rounded" />
                    <span className="min-w-0 flex-1 truncate">{z.name}</span>
                  </label>
                ))}
                {shown.length === 0 && <p className="col-span-2 py-4 text-center text-[12px] text-ink-dim">{g.empty}</p>}
              </div>
            </div>
          </div>

          {error !== '' && <p className="text-[11px] text-danger">{error}</p>}
        </div>

        <div className="flex h-[58px] shrink-0 items-center gap-2 border-t border-line px-5">
          <button type="button" onClick={onClose}
            className="h-[34px] w-[58px] rounded-[8px] border border-line bg-shell text-[13px] font-semibold text-ink hover:bg-shell-2">
            {g.cancel}
          </button>
          <button type="button" disabled={saving} onClick={() => void save()}
            className="h-[34px] w-[58px] rounded-[8px] bg-brand text-[13px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
            {g.save}
          </button>
        </div>
      </div>
    </div>
  );
}
