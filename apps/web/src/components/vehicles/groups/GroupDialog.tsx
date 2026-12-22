'use client';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { CloseIcon, SearchIcon } from '@/components/ui/icons';
import type { VehicleGroup } from '@/lib/use-groups';

interface Device { id: string; name: string; groupId: string | null }

interface Props {
  open: boolean;
  /** The group being renamed, or null when a new one is being made. */
  group: VehicleGroup | null;
  devices: Device[];
  groups: VehicleGroup[];
  onClose: () => void;
  onSaved: () => void;
}

const PAGE = 12;

/**
 * «مجموعة السيارات»: the title box and the device list, in the platform's own dialog. The
 * checks are a draft until save; a save posts the group and then its full membership.
 */
export function GroupDialog({ open, group, devices, groups, onClose, onSaved }: Props) {
  const t = useT();
  const [name, setName] = useState('');
  const [entity, setEntity] = useState('');
  const [forwarding, setForwarding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'unassigned' | 'all' | string>('unassigned');
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? '');
    setEntity(group?.entity ?? '');
    setForwarding(group?.electronEnabled ?? false);
    setPicked(group?.memberIds ?? []);
    setQuery('');
    setScope('unassigned');
    setPage(1);
  }, [open, group]);

  const shown = useMemo(() => devices.filter((d) => {
    if (scope === 'unassigned' && d.groupId) return false;
    if (scope !== 'unassigned' && scope !== 'all' && d.groupId !== scope) return false;
    return d.name.toLowerCase().includes(query.trim().toLowerCase());
  }), [devices, scope, query]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const slice = shown.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const save = async () => {
    setSaving(true);
    try {
      if (group) {
        await api(`/vehicles/groups/${group.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
        await api(`/vehicles/groups/${group.id}/settings`, {
          method: 'PATCH',
          body: JSON.stringify({ entity: entity.trim() === '' ? null : entity.trim(), electronEnabled: forwarding }),
        });
        await api(`/vehicles/groups/${group.id}/members`, { method: 'PUT', body: JSON.stringify({ vehicleIds: picked }) });
      } else {
        // A new group is created by name, then its forwarding settings are saved: the same two calls the
        // screen makes for the switch, so there is one path that writes them.
        const created = await api<{ id: string }>('/vehicles/groups', {
          method: 'POST',
          body: JSON.stringify({ name, vehicleIds: picked }),
        });
        await api(`/vehicles/groups/${created.id}/settings`, {
          method: 'PATCH',
          body: JSON.stringify({ entity: entity.trim() === '' ? null : entity.trim(), electronEnabled: forwarding }),
        });
      }
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={group ? t.groups.editTitle : t.groups.addTitle} onMouseDown={(e) => e.stopPropagation()}
        className="absolute left-1/2 top-[28px] flex h-[657px] w-[690px] max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
          {/* The title says which of the two things the dialog is doing: «مجموعة السيارات» on a new
              group, «تعديل مجموعة» on an existing one. It used to say the first either way, which read
              as "you are adding a new group" while editing one. */}
          <h2 className="text-[15px] font-bold text-ink">{group ? t.groups.editTitle : t.groups.addTitle}</h2>
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-lg border border-line text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
          <label className="block">
            <span className="mb-1 block text-[12.5px] text-ink-dim">{t.groups.nameLabel}</span>
            <span className="relative block">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.groups.namePlaceholder}
                className="h-[30px] w-full rounded-[10px] border border-line bg-shell ps-2.5 pe-8 text-[12px] text-ink outline-none focus:ring-brand" />
              {name !== '' && (
                <button type="button" onClick={() => setName('')} aria-label={t.groups.clearName}
                  className="absolute end-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink">
                  <CloseIcon className="size-3.5" />
                </button>
              )}
            </span>
          </label>

          <label className="block">
            <span className="mb-1 block text-[12.5px] text-ink-dim">{t.groups.entityLabel}</span>
            <input value={entity} onChange={(e) => setEntity(e.target.value)} placeholder={t.groups.entityPlaceholder}
              maxLength={60}
              className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2.5 text-[12px] text-ink outline-none focus:ring-brand" />
          </label>

          <div className="flex items-start gap-3 rounded-xl border border-line px-3 py-2.5">
            <button type="button" role="switch" aria-checked={forwarding} aria-label={t.groups.forwarding}
              onClick={() => setForwarding((v) => !v)}
              className={`relative mt-0.5 inline-flex h-[18px] w-[34px] shrink-0 items-center rounded-full transition ${forwarding ? 'bg-[#00AD5C]' : 'bg-shell-3'}`}>
              <span aria-hidden
                className={`absolute top-[2px] size-[14px] rounded-full bg-white shadow-sm transition-all ${forwarding ? 'start-[18px]' : 'start-[2px]'}`} />
            </button>
            <span className="min-w-0">
              <span className="block text-[12.5px] text-ink">{t.groups.forwarding}</span>
              <span className="block text-[11.5px] text-ink-dim">{t.groups.forwardingHint}</span>
            </span>
          </div>

          <div>
            <span className="mb-1 block text-[12.5px] text-ink-dim">{t.groups.devices}</span>
            <div className="rounded-xl border border-line">
              <div className="flex items-center gap-3 border-b border-line px-3 py-2">
                <div className="relative w-[212px]">
                  <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
                  <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.groups.searchDevices}
                    className="h-[30px] w-full rounded-[10px] bg-shell-2 ps-2.5 pe-7 text-[12px] text-ink outline-none focus:ring-brand" />
                </div>
                <div className="ms-auto flex items-center gap-3 text-[12px] text-brand">
                  <button type="button" onClick={() => setPicked([...new Set([...picked, ...shown.map((d) => d.id)])])}>{t.groups.selectAll}</button>
                  <span className="text-line">|</span>
                  <button type="button" onClick={() => setPicked(picked.filter((id) => !shown.some((d) => d.id === id)))}>{t.groups.clearAll}</button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5">
                <select value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }}
                  className="h-[26px] rounded-lg bg-shell-2 px-1.5 text-[11.5px] text-ink outline-none focus:ring-brand">
                  <option value="unassigned">{t.groups.notInGroup}</option>
                  <option value="all">{t.groups.allDevices}</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>

              <div className="grid max-h-[300px] grid-cols-2 gap-x-3 gap-y-1 overflow-y-auto px-3 py-2">
                {slice.map((d) => (
                  <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-[12px] text-ink hover:bg-shell-2">
                    <input type="checkbox" checked={picked.includes(d.id)} onChange={() => toggle(d.id)} className="size-[14px] shrink-0 rounded" />
                    <span className="min-w-0 flex-1 truncate">{d.name}</span>
                  </label>
                ))}
                {shown.length === 0 && <p className="col-span-2 py-6 text-center text-[12px] text-ink-dim">{t.groups.empty}</p>}
              </div>

              <div className="flex items-center justify-center gap-2 border-t border-line py-1.5 text-[12px] text-ink-dim">
                <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="previous"
                  className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
                <span className="grid size-6 place-items-center rounded-lg border border-line text-ink">{Math.min(page, pages)}</span>
                <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} aria-label="next"
                  className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex h-[70px] shrink-0 items-center gap-2 border-t border-line px-5">
          <button type="button" onClick={onClose}
            className="h-[34px] w-[58px] rounded-[8px] border border-line bg-shell text-[13px] font-semibold text-ink hover:bg-shell-2">
            {t.groups.cancel}
          </button>
          <button type="button" disabled={saving} onClick={() => void save()}
            className="h-[34px] w-[57px] rounded-[8px] bg-brand text-[13px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
            {t.groups.save}
          </button>
        </div>
      </div>
    </div>
  );
}
