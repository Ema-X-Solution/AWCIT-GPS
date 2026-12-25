'use client';
import { useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FormActions, readError, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { formatTableDate, formatTableTime } from '@/lib/format';
import { SearchIcon, TrashIcon } from '../../ui/icons';
import { usePaged } from './usePaged';
import { apiErrorMessage } from '@/lib/api-error';

interface Service {
  id: string; vehicleId: string; name: string; expiresAt: string | null; expired: boolean;
  expiryType: 'odometer' | 'date' | 'engineHours'; period: number | null; lastServiceAt: string | null;
  departureEventCapture: boolean; renewAfterExpiry: boolean; allowExpiredValue: boolean;
  currentOdometer: number | null; currentEngineHours: number | null; description: string | null; email: string | null;
  createdAt: string; updatedAt: string;
}

type Draft = {
  name: string; expiresAt: string; expiryType: 'odometer' | 'date' | 'engineHours'; period: number | null;
  lastServiceAt: string; email: string; description: string;
  departureEventCapture: boolean; renewAfterExpiry: boolean; allowExpiredValue: boolean;
};

const EMPTY: Draft = {
  name: '', expiresAt: '', expiryType: 'date', period: null, lastServiceAt: '', email: '', description: '',
  departureEventCapture: false, renewAfterExpiry: false, allowExpiredValue: false,
};

/** «الصيانة»: one row per service, with the platform's own fields. Odometer and engine hours read only. */
export function MaintenanceTab({ vehicleId }: { vehicleId: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { rows, page, setPage, loading, failed, reload } = usePaged<Service>(`/vehicles/${vehicleId}/services`, query);
  // The service dialog is a form of its own; the name is the one rule the screen enforced.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const schema = z.object({
    name: z.string().trim().min(1, t.common.nameRequired),
    expiresAt: z.string(), expiryType: z.enum(['date', 'odometer', 'engineHours']), period: z.number().nullable(),
    lastServiceAt: z.string(), email: z.string(), description: z.string(),
    departureEventCapture: z.boolean(), renewAfterExpiry: z.boolean(), allowExpiredValue: z.boolean(),
  });
  const form = useZodForm(schema, { defaultValues: EMPTY });
  const { register, setValue, watch, reset, handleSubmit, formState } = form;
  const draft = watch();

  const openCreate = () => { reset({ ...EMPTY }); setEditingId(null); setOpen(true); };
  const openEdit = (s: Service) => {
    reset({
      name: s.name, expiresAt: s.expiresAt ?? '', expiryType: s.expiryType, period: s.period,
      lastServiceAt: s.lastServiceAt ?? '', email: s.email ?? '', description: s.description ?? '',
      departureEventCapture: s.departureEventCapture, renewAfterExpiry: s.renewAfterExpiry, allowExpiredValue: s.allowExpiredValue,
    });
    setEditingId(s.id);
    setOpen(true);
  };

  const save = handleSubmit(async (values) => {
    const body = {
      name: values.name.trim(), expiresAt: values.expiresAt || undefined, expiryType: values.expiryType,
      period: values.period ?? undefined, lastServiceAt: values.lastServiceAt || undefined,
      departureEventCapture: values.departureEventCapture, renewAfterExpiry: values.renewAfterExpiry,
      allowExpiredValue: values.allowExpiredValue, description: values.description || undefined, email: values.email || undefined,
    };
    try {
      if (editingId) await api(`/vehicles/${vehicleId}/services/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api(`/vehicles/${vehicleId}/services`, { method: 'POST', body: JSON.stringify(body) });
      notify.success(t.common.saved);
      setOpen(false);
      reload();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

  const remove = async (s: Service) => {
    await api(`/vehicles/${vehicleId}/services/${s.id}`, { method: 'DELETE' });
    reload();
  };

  const dash = '-';
  const field = 'mt-1 h-8 w-full rounded-lg bg-[#F3F5F7] px-2.5 text-[12px] text-ink outline-none';

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative w-[250px]">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.list.searchShort}
            className="h-8 w-full rounded-full bg-[#F3F5F7] ps-3 pe-8 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
        </div>
        <button type="button" onClick={openCreate}
          className="ms-auto h-[34px] rounded-lg bg-[#0AA5CA] px-3 text-[12px] font-semibold text-white hover:opacity-90">
          {t.window.add}
        </button>
      </div>

      <table className="w-full table-fixed border-collapse text-[12px] text-ink">
        <thead className="bg-shell-2 text-[11.5px] font-medium text-ink-dim">
          <tr className="h-8">
            <th className="px-3 text-start">{t.window.name}</th>
            <th className="px-3 text-start">{t.window.expiresAt}</th>
            <th className="px-3 text-start">{t.window.expiryType}</th>
            <th className="px-3 text-start">{t.window.currentOdometer}</th>
            <th className="px-3 text-start">{t.window.currentEngineHours}</th>
            <th className="w-[112px]" />
          </tr>
        </thead>
        <tbody>
          {rows?.items.map((s) => (
            <tr key={s.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
              <td className="truncate px-3">{s.name}</td>
              <td className="whitespace-nowrap px-3 tabular-nums">
                <span className="inline-flex items-center gap-2">
                  {/* Latin digits left to right, so the date never swaps places with the time under RTL. */}
                  <span dir="ltr">{s.expiresAt ? (s.expiryType === 'date' ? formatTableDate(s.expiresAt) : formatTableTime(s.expiresAt)) : dash}</span>
                  {s.expired && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">{t.window.expired}</span>}
                </span>
              </td>
              <td className="truncate px-3 text-ink-dim">{t.window.expiryTypes[s.expiryType]}</td>
              <td className="px-3 tabular-nums">{s.currentOdometer ?? dash}</td>
              <td className="px-3 tabular-nums">{s.currentEngineHours ?? dash}</td>
              <td className="px-2"><div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                <button type="button" onClick={() => openEdit(s)} aria-label={t.window.edit}
                  className="me-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-brand hover:bg-shell-2">{t.window.edit}</button>
                <button type="button" onClick={() => void remove(s)} aria-label={t.groups.menuDelete}
                  className="rounded-md px-1 py-0.5 text-red-600 hover:bg-shell-2"><TrashIcon className="size-3.5" /></button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {loading && (
        <table className="w-full border-collapse text-[12px]"><tbody><TableSkeleton columns={4} rows={4} rowHeight={30} /></tbody></table>
      )}

      {!loading && (rows?.items.length ?? 0) === 0 && (
        <p className="py-8 text-center text-[12.5px] text-ink-dim">{failed ? t.common.error : t.groups.empty}</p>
      )}

      {rows && rows.totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 text-[12px] text-ink-dim">
          <button type="button" onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} aria-label="previous"
            className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
          <span className="tabular-nums text-ink">{page} / {rows.totalPages}</span>
          <button type="button" onClick={() => setPage(Math.min(rows.totalPages, page + 1))} disabled={page >= rows.totalPages} aria-label="next"
            className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={t.window.tabs.maintenance} onMouseDown={(e) => e.stopPropagation()}
            className="w-[560px] max-w-[calc(100vw-1rem)] rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <h3 className="mb-3 text-[14px] font-bold text-ink">{editingId ? t.window.edit : t.window.add}</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2 block text-[12px] text-ink-dim">{t.window.name}
                  <input {...register('name')} className={field} />
                  {readError(formState.errors, 'name') && (
                    <span className="mt-1 block text-[11px] font-medium text-danger">{readError(formState.errors, 'name')}</span>
                  )}
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.expiresAt}
                  <input type="date" {...register('expiresAt')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.expiryType}
                  <select value={draft.expiryType}
                    onChange={(e) => setValue('expiryType', e.target.value as Draft['expiryType'], { shouldDirty: true })} className={field}>
                    {(['date', 'odometer', 'engineHours'] as const).map((k) => <option key={k} value={k}>{t.window.expiryTypes[k]}</option>)}
                  </select>
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.period}
                  <input type="number" value={draft.period ?? ''}
                    onChange={(e) => setValue('period', e.target.value === '' ? null : Number(e.target.value), { shouldDirty: true })} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.lastServiceAt}
                  <input type="date" value={draft.lastServiceAt.slice(0, 10)}
                    onChange={(e) => setValue('lastServiceAt', e.target.value, { shouldDirty: true })} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.email}
                  <input type="email" {...register('email')} className={field} />
                </label>
                <label className="col-span-2 block text-[12px] text-ink-dim">{t.window.description}
                  <input {...register('description')} className={field} />
                </label>
                <label className="flex items-center gap-2 text-[12px] text-ink">
                  <input type="checkbox" checked={draft.departureEventCapture}
                    onChange={(e) => setValue('departureEventCapture', e.target.checked, { shouldDirty: true })} />
                  {t.window.departureEventCapture}
                </label>
                <label className="flex items-center gap-2 text-[12px] text-ink">
                  <input type="checkbox" checked={draft.renewAfterExpiry}
                    onChange={(e) => setValue('renewAfterExpiry', e.target.checked, { shouldDirty: true })} />
                  {t.window.renewAfterExpiry}
                </label>
                <label className="flex items-center gap-2 text-[12px] text-ink">
                  <input type="checkbox" checked={draft.allowExpiredValue}
                    onChange={(e) => setValue('allowExpiredValue', e.target.checked, { shouldDirty: true })} />
                  {t.window.allowExpiredValue}
                </label>
              </div>
              <div className="mt-4">
                <FormActions submitLabel={t.common.save} cancelLabel={t.common.cancel} onCancel={() => setOpen(false)}
                  submitting={formState.isSubmitting} />
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
