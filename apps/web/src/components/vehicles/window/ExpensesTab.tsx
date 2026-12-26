'use client';
import { useEffect, useState } from 'react';
import { zoneDayKey } from '@/lib/time-zone';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FormActions, readError, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { formatTableDate } from '@/lib/format';
import { SearchIcon, TrashIcon } from '../../ui/icons';
import { usePaged } from './usePaged';
import { apiErrorMessage } from '@/lib/api-error';

interface ExpenseType { id: string; name: string }
interface Expense {
  id: string; vehicleId: string; name: string; spentAt: string; typeId: string | null; type: ExpenseType | null;
  quantity: string; unitCost: string; total: string; supplier: string | null; buyer: string | null;
  invoiceNumber: string | null; notes: string | null; createdAt: string; updatedAt: string;
}

type Draft = {
  name: string; spentAt: string; typeId: string; quantity: string; unitCost: string;
  supplier: string; buyer: string; invoiceNumber: string; notes: string;
};

// The platform's today: between midnight and 03:00 in Riyadh, UTC's date is still yesterday's.
const today = () => zoneDayKey(new Date());

/** «نفقات»: money spent on the vehicle. Quantity and unit price are two-decimal strings from the API; the total is computed there, never here. */
export function ExpensesTab({ vehicleId }: { vehicleId: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { rows, page, setPage, loading, failed, reload } = usePaged<Expense>(`/vehicles/${vehicleId}/expenses`, query);
  const [types, setTypes] = useState<ExpenseType[]>([]);
  const [currency, setCurrency] = useState('SAR');
  // The expense dialog is a form of its own: the name is the rule the screen enforced, and the rest
  // are the strings the api takes.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const schema = z.object({
    name: z.string().trim().min(1, t.common.nameRequired),
    spentAt: z.string(), typeId: z.string(), quantity: z.string(), unitCost: z.string(),
    supplier: z.string(), buyer: z.string(), invoiceNumber: z.string(), notes: z.string(),
  });
  const form = useZodForm(schema, {
    defaultValues: { name: '', spentAt: today(), typeId: '', quantity: '1.00', unitCost: '0.00', supplier: '', buyer: '', invoiceNumber: '', notes: '' },
  });
  const { register, handleSubmit, reset, formState } = form;

  const openCreate = () => {
    reset({ name: '', spentAt: today(), typeId: '', quantity: '1.00', unitCost: '0.00', supplier: '', buyer: '', invoiceNumber: '', notes: '' });
    setEditingId(null);
    setOpen(true);
  };
  const openEdit = (e: Expense) => {
    reset({
      name: e.name, spentAt: e.spentAt?.slice(0, 10) ?? '', typeId: e.typeId ?? '', quantity: e.quantity, unitCost: e.unitCost,
      supplier: e.supplier ?? '', buyer: e.buyer ?? '', invoiceNumber: e.invoiceNumber ?? '', notes: e.notes ?? '',
    });
    setEditingId(e.id);
    setOpen(true);
  };

  useEffect(() => {
    api<ExpenseType[] | { items: ExpenseType[] }>('/expense-types')
      .then((r) => setTypes(Array.isArray(r) ? r : r.items))
      .catch(() => setTypes([]));
    api<{ currency: string }>('/settings/currency').then((r) => setCurrency(r.currency)).catch(() => undefined);
  }, []);

  const save = handleSubmit(async (values) => {
    const body = {
      name: values.name.trim(), quantity: Number(values.quantity || 0), unitCost: Number(values.unitCost || 0),
      spentAt: values.spentAt || undefined, typeId: values.typeId || undefined,
      supplier: values.supplier || undefined, buyer: values.buyer || undefined,
      invoiceNumber: values.invoiceNumber || undefined, notes: values.notes || undefined,
    };
    try {
      if (editingId) await api(`/vehicles/${vehicleId}/expenses/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api(`/vehicles/${vehicleId}/expenses`, { method: 'POST', body: JSON.stringify(body) });
      notify.success(t.common.saved);
      setOpen(false);
      reload();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

  const remove = async (e: Expense) => {
    await api(`/vehicles/${vehicleId}/expenses/${e.id}`, { method: 'DELETE' });
    reload();
  };

  const field = 'mt-1 h-8 w-full rounded-lg bg-[#F3F5F7] px-2.5 text-[12px] text-ink outline-none';

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative w-[250px]">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.list.searchShort}
            className="h-8 w-full rounded-full bg-[#F3F5F7] ps-3 pe-8 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
        </div>
        <span className="ms-2 text-[12px] text-ink-dim">{currency}</span>
        <button type="button" onClick={openCreate}
          className="ms-auto h-[34px] rounded-lg bg-[#0AA5CA] px-3 text-[12px] font-semibold text-white hover:opacity-90">
          {t.window.add}
        </button>
      </div>

      <table className="w-full table-fixed border-collapse text-[12px] text-ink">
        <thead className="bg-shell-2 text-[11.5px] font-medium text-ink-dim">
          <tr className="h-8">
            <th className="px-3 text-start">{t.window.name}</th>
            <th className="w-[110px] px-3 text-start">{t.window.date}</th>
            <th className="w-[130px] px-3 text-start">{t.window.expenseType}</th>
            <th className="w-[90px] px-3 text-start">{t.window.quantity}</th>
            <th className="w-[110px] px-3 text-start">{t.window.unitCost}</th>
            <th className="w-[110px] px-3 text-start">{t.window.total}</th>
            <th className="w-[112px]" />
          </tr>
        </thead>
        <tbody>
          {rows?.items.map((e) => (
            <tr key={e.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
              <td className="truncate px-3">{e.name}</td>
              <td className="truncate px-3 tabular-nums text-ink-dim">{e.spentAt ? formatTableDate(e.spentAt) : '-'}</td>
              <td className="truncate px-3 text-ink-dim">{e.type?.name ?? '-'}</td>
              <td className="truncate px-3 tabular-nums">{e.quantity}</td>
              <td className="truncate px-3 tabular-nums">{e.unitCost}</td>
              <td className="truncate px-3 tabular-nums font-semibold">{e.total}</td>
              <td className="px-2"><div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                <button type="button" onClick={() => openEdit(e)}
                  className="me-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-brand hover:bg-shell-2">{t.window.edit}</button>
                <button type="button" onClick={() => void remove(e)} aria-label={t.groups.menuDelete}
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
          <div role="dialog" aria-modal="true" aria-label={t.window.tabs.expenses} onMouseDown={(ev) => ev.stopPropagation()}
            className="w-[560px] max-w-[calc(100vw-1rem)] rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <h3 className="mb-3 text-[14px] font-bold text-ink">{editingId ? t.window.edit : t.window.add}</h3>
              <div className="grid grid-cols-3 gap-3">
                <label className="col-span-2 block text-[12px] text-ink-dim">{t.window.name}
                  <input {...register('name')} className={field} />
                  {readError(formState.errors, 'name') && (
                    <span className="mt-1 block text-[11px] font-medium text-danger">{readError(formState.errors, 'name')}</span>
                  )}
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.date}
                  <input type="date" {...register('spentAt')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.expenseType}
                  <select {...register('typeId')} className={field}>
                    <option value="">-</option>
                    {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.name}</option>)}
                  </select>
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.quantity}
                  <input inputMode="decimal" {...register('quantity')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.unitCost} ({currency})
                  <input inputMode="decimal" {...register('unitCost')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.supplier}
                  <input {...register('supplier')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.buyer}
                  <input {...register('buyer')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.invoiceNumber}
                  <input {...register('invoiceNumber')} className={field} />
                </label>
                <label className="col-span-3 block text-[12px] text-ink-dim">{t.window.notes}
                  <textarea {...register('notes')} rows={2}
                    className="mt-1 w-full rounded-lg bg-[#F3F5F7] px-2.5 py-1.5 text-[12px] text-ink outline-none" />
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
