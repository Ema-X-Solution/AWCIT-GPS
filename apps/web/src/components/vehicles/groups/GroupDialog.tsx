'use client';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { CloseIcon, SearchIcon } from '@/components/ui/icons';
import { Field, FormActions, FormProvider, useZodForm } from '@/components/ui/form';
import { Switch } from '@/components/ui/Switch';
import { notify } from '@/components/ui/toast';
import type { VehicleGroup } from '@/lib/use-groups';
import { apiErrorMessage } from '@/lib/api-error';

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
 * The group's own fields. The title is the only one that has to be there; the entity and the
 * forwarding switch are optional, and the member list is kept beside them in the same form store.
 */
const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  entity: z.string().trim().max(60),
  forwarding: z.boolean(),
  memberIds: z.array(z.string()),
});

type GroupValues = z.infer<typeof groupSchema>;

/**
 * «مجموعة السيارات»: the title box and the device list, in the platform's own dialog. The checks are
 * a draft until save; a save posts the group and then its full membership.
 *
 * The form is react-hook-form with a zod schema and the shared footer, so the title is required before
 * anything is sent and the operator hears whether the save landed.
 */
export function GroupDialog({ open, group, devices, groups, onClose, onSaved }: Props) {
  const t = useT();
  const form = useZodForm(groupSchema, {
    defaultValues: { name: '', entity: '', forwarding: false, memberIds: [] },
  });
  const { register, watch, setValue, reset, handleSubmit, formState } = form;
  const picked = watch('memberIds');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'unassigned' | 'all' | string>('unassigned');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!open) return;
    reset({
      name: group?.name ?? '',
      entity: group?.entity ?? '',
      forwarding: group?.electronEnabled ?? false,
      memberIds: group?.memberIds ?? [],
    });
    setQuery('');
    setScope('unassigned');
    setPage(1);
  }, [open, group, reset]);

  const shown = useMemo(() => devices.filter((d) => {
    if (scope === 'unassigned' && d.groupId) return false;
    if (scope !== 'unassigned' && scope !== 'all' && d.groupId !== scope) return false;
    return d.name.toLowerCase().includes(query.trim().toLowerCase());
  }), [devices, scope, query]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const slice = shown.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);
  const toggle = (id: string) => setValue('memberIds', picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id], { shouldDirty: true });

  const save = handleSubmit(async (values) => {
    try {
      const settings = { entity: values.entity.trim() === '' ? null : values.entity.trim(), electronEnabled: values.forwarding };
      if (group) {
        await api(`/vehicles/groups/${group.id}`, { method: 'PATCH', body: JSON.stringify({ name: values.name }) });
        await api(`/vehicles/groups/${group.id}/settings`, { method: 'PATCH', body: JSON.stringify(settings) });
        await api(`/vehicles/groups/${group.id}/members`, { method: 'PUT', body: JSON.stringify({ vehicleIds: values.memberIds }) });
      } else {
        // A new group is created by name, then its forwarding settings are saved: the same two calls the
        // screen makes for the switch, so there is one path that writes them.
        const created = await api<{ id: string }>('/vehicles/groups', {
          method: 'POST',
          body: JSON.stringify({ name: values.name, vehicleIds: values.memberIds }),
        });
        await api(`/vehicles/groups/${created.id}/settings`, { method: 'PATCH', body: JSON.stringify(settings) });
      }
      notify.success(t.groups.savedToast);
      onSaved();
      onClose();
    } catch (error) {
      notify.error(apiErrorMessage(error, t));
    }
  });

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

        <FormProvider {...form}>
        <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
            <Field name="name" label={t.groups.nameLabel}>
              <input {...register('name')} placeholder={t.groups.namePlaceholder} aria-label={t.groups.nameLabel}
                className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2.5 text-[12px] text-ink outline-none focus:ring-brand" />
            </Field>

            <Field name="entity" label={t.groups.entityLabel}>
              <input {...register('entity')} placeholder={t.groups.entityPlaceholder} aria-label={t.groups.entityLabel} maxLength={60}
                className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2.5 text-[12px] text-ink outline-none focus:ring-brand" />
            </Field>

            <div className="flex items-start gap-3 rounded-xl border border-line px-3 py-2.5">
              <span className="mt-0.5">
                <Switch checked={watch('forwarding')} onChange={(next) => setValue('forwarding', next, { shouldDirty: true })} label={t.groups.forwarding} />
              </span>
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
                      aria-label={t.groups.searchDevices}
                      className="h-[30px] w-full rounded-[10px] bg-shell-2 ps-2.5 pe-7 text-[12px] text-ink outline-none focus:ring-brand" />
                  </div>
                  <div className="ms-auto flex items-center gap-3 text-[12px] text-brand">
                    <button type="button" onClick={() => setValue('memberIds', [...new Set([...picked, ...shown.map((d) => d.id)])], { shouldDirty: true })}>{t.groups.selectAll}</button>
                    <span className="text-line">|</span>
                    <button type="button" onClick={() => setValue('memberIds', picked.filter((id) => !shown.some((d) => d.id === id)), { shouldDirty: true })}>{t.groups.clearAll}</button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5">
                  <select value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }} aria-label={t.groups.notInGroup}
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
                  <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label={t.table.prevPage}
                    className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
                  <span className="grid size-6 place-items-center rounded-lg border border-line text-ink">{Math.min(page, pages)}</span>
                  <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} aria-label={t.table.nextPage}
                    className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex h-[70px] shrink-0 items-center border-t border-line px-5">
            <FormActions submitLabel={t.groups.save} cancelLabel={t.groups.cancel} onCancel={onClose} submitting={formState.isSubmitting} />
          </div>
        </form>
        </FormProvider>
      </div>
    </div>
  );
}
