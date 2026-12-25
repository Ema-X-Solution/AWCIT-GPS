'use client';
import { useState } from 'react';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { apiErrorMessage } from '@/lib/api-error';
import { useT } from '@/lib/i18n';
import { FormActions, readError, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { SearchIcon, TrashIcon } from '../../ui/icons';
import { usePaged } from './usePaged';

interface Sensor { id: string; vehicleId: string; name: string; template: string; createdAt: string; updatedAt: string }

/** «أجهزة الاستشعار»: the definitions on this vehicle — a name and a template, no readings. */
export function SensorsTab({ vehicleId }: { vehicleId: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { rows, page, setPage, loading, failed, reload } = usePaged<Sensor>(`/vehicles/${vehicleId}/sensors`, query);
  // The little dialog is a form of its own: a name and a template, with the name the one rule.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const schema = z.object({ name: z.string().trim().min(1, t.common.nameRequired), template: z.string() });
  const form = useZodForm(schema, { defaultValues: { name: '', template: '' } });
  const { register, reset, handleSubmit, formState } = form;

  const openCreate = () => { reset({ name: '', template: '' }); setEditingId(null); setOpen(true); };
  const openEdit = (s: Sensor) => { reset({ name: s.name, template: s.template }); setEditingId(s.id); setOpen(true); };

  const save = handleSubmit(async (values) => {
    const body = JSON.stringify({ name: values.name.trim(), template: values.template.trim() });
    try {
      if (editingId) await api(`/vehicles/${vehicleId}/sensors/${editingId}`, { method: 'PATCH', body });
      else await api(`/vehicles/${vehicleId}/sensors`, { method: 'POST', body });
      notify.success(t.common.saved);
      setOpen(false);
      reload();
    } catch (e) {
      notify.error(e instanceof ApiError && e.status === 409 ? t.window.duplicate : apiErrorMessage(e, t));
    }
  });

  const remove = async (s: Sensor) => {
    await api(`/vehicles/${vehicleId}/sensors/${s.id}`, { method: 'DELETE' });
    reload();
  };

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
            <th className="px-3 text-start">{t.window.template}</th>
            <th className="w-[112px]" />
          </tr>
        </thead>
        <tbody>
          {rows?.items.map((s) => (
            <tr key={s.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
              <td className="truncate px-3">{s.name}</td>
              <td className="truncate px-3 text-ink-dim">{s.template}</td>
              <td className="px-2"><div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                <button type="button" onClick={() => openEdit(s)} aria-label={t.menu.edit}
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
          <div role="dialog" aria-modal="true" aria-label={t.window.tabs.sensors} onMouseDown={(e) => e.stopPropagation()}
            className="w-[420px] max-w-[calc(100vw-1rem)] rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <h3 className="mb-3 text-[14px] font-bold text-ink">{editingId ? t.window.edit : t.window.add}</h3>
              <label className="mb-2 block text-[12px] text-ink-dim">{t.window.name}
                <input {...register('name')} className="mt-1 h-9 w-full rounded-lg bg-[#F3F5F7] px-3 text-[12.5px] text-ink outline-none" />
                {readError(formState.errors, 'name') && (
                  <span className="mt-1 block text-[11px] font-medium text-danger">{readError(formState.errors, 'name')}</span>
                )}
              </label>
              <label className="mb-3 block text-[12px] text-ink-dim">{t.window.template}
                <input {...register('template')} className="mt-1 h-9 w-full rounded-lg bg-[#F3F5F7] px-3 text-[12.5px] text-ink outline-none" />
              </label>
              <FormActions submitLabel={t.common.save} cancelLabel={t.common.cancel} onCancel={() => setOpen(false)}
                submitting={formState.isSubmitting} />
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
