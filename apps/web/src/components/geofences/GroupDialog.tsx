'use client';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { CloseIcon, FenceIcon, SearchIcon } from '@/components/ui/icons';
import { Field, FormActions, FormProvider, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import type { Geofence, GeofenceGroup } from '@/lib/types';
import { apiErrorMessage } from '@/lib/api-error';

/** The group's own fields: a title that has to be there, and the zones it holds. */
const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  zoneIds: z.array(z.string()),
});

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
  const form = useZodForm(groupSchema, { defaultValues: { name: '', zoneIds: [] } });
  const { register, watch, setValue, reset, handleSubmit, formState } = form;
  const picked = watch('zoneIds');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    reset({ name: group?.name ?? '', zoneIds: group?.zoneIds ?? [] });
    setQuery('');
  }, [open, group, reset]);

  const shown = useMemo(() => zones.filter((z) => z.name.includes(query.trim())), [zones, query]);
  const toggle = (id: string) => setValue('zoneIds', picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id], { shouldDirty: true });

  const save = handleSubmit(async (values) => {
    try {
      const saved = group
        ? await api<GeofenceGroup>(`/geofences/groups/${group.id}`, { method: 'PATCH', body: JSON.stringify({ name: values.name }) })
        : await api<GeofenceGroup>('/geofences/groups', { method: 'POST', body: JSON.stringify({ name: values.name, geofenceIds: values.zoneIds }) });
      if (group) await api(`/geofences/groups/${group.id}/zones`, { method: 'PUT', body: JSON.stringify({ geofenceIds: values.zoneIds }) });
      notify.success(g.groupSaved);
      onSaved(saved);
      onClose();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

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

        <FormProvider {...form}>
        <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
          <Field name="name" label={g.groupNameLabel}>
            <input {...register('name')} placeholder={g.groupNamePlaceholder} aria-label={g.groupNameLabel}
              className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2.5 text-[12px] text-ink outline-none focus:ring-brand" />
          </Field>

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
                  <button type="button" onClick={() => setValue('zoneIds', [...new Set([...picked, ...shown.map((z) => z.id)])], { shouldDirty: true })}>{g.groupSelectAll}</button>
                  <span className="text-line">|</span>
                  <button type="button" onClick={() => setValue('zoneIds', picked.filter((id) => !shown.some((z) => z.id === id)), { shouldDirty: true })}>{g.groupClearAll}</button>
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

        </div>

        <div className="flex h-[58px] shrink-0 items-center border-t border-line px-5">
          <FormActions submitLabel={g.save} cancelLabel={g.cancel} onCancel={onClose} submitting={formState.isSubmitting} />
        </div>
        </form>
        </FormProvider>
      </div>
    </div>
  );
}
