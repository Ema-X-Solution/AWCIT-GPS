'use client';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FormActions, readError, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { SearchIcon, TrashIcon } from '../../ui/icons';
import { usePaged } from './usePaged';
import { apiErrorMessage } from '@/lib/api-error';

interface Camera { id: string; vehicleId: string; cameraModelId: string; modelName: string; name: string | null; showPiece: boolean; ftpUsername: string | null; hasFtpPassword: boolean; createdAt: string }
interface CameraModel { id: string; name: string }

const EMPTY: { cameraModelId: string; name: string; showPiece: boolean; ftpUsername: string; ftpPassword: string } = {
  cameraModelId: '', name: '', showPiece: true, ftpUsername: '', ftpPassword: '',
};

/** «كاميرات»: the cameras fitted to this vehicle. The stored password never comes back, only whether one exists. */
export function CamerasTab({ vehicleId }: { vehicleId: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { rows, page, setPage, loading, failed, reload } = usePaged<Camera>(`/vehicles/${vehicleId}/cameras`, query);
  const [models, setModels] = useState<CameraModel[]>([]);
  // The dialog is a form of its own. Its one rule is the model, which is why a camera without one
  // never saves - the same guard the screen had before, now stated where the value lives.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const schema = z.object({
    cameraModelId: z.string().min(1, t.window.model),
    name: z.string(), showPiece: z.boolean(), ftpUsername: z.string(), ftpPassword: z.string(),
  });
  const form = useZodForm(schema, { defaultValues: EMPTY });
  const { register, setValue, watch, reset, handleSubmit, formState } = form;
  const draft = watch();

  const openCreate = () => { reset({ ...EMPTY, cameraModelId: models[0]?.id ?? '' }); setEditingId(null); setOpen(true); };
  const openEdit = (c: Camera) => {
    reset({ cameraModelId: c.cameraModelId, name: c.name ?? '', showPiece: c.showPiece, ftpUsername: c.ftpUsername ?? '', ftpPassword: '' });
    setEditingId(c.id);
    setOpen(true);
  };

  useEffect(() => {
    api<CameraModel[] | { items: CameraModel[] }>('/camera-models')
      .then((r) => setModels(Array.isArray(r) ? r : r.items))
      .catch(() => setModels([]));
  }, []);

  const save = handleSubmit(async (values) => {
    const body = {
      cameraModelId: values.cameraModelId, name: values.name || undefined, showPiece: values.showPiece,
      ftpUsername: values.ftpUsername || undefined,
      ...(editingId ? { ftpPassword: values.ftpPassword } : values.ftpPassword ? { ftpPassword: values.ftpPassword } : {}),
    };
    try {
      if (editingId) await api(`/vehicles/${vehicleId}/cameras/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api(`/vehicles/${vehicleId}/cameras`, { method: 'POST', body: JSON.stringify(body) });
      notify.success(t.common.saved);
      setOpen(false);
      reload();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

  const remove = async (c: Camera) => {
    await api(`/vehicles/${vehicleId}/cameras/${c.id}`, { method: 'DELETE' });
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
        <button type="button" onClick={openCreate}
          className="ms-auto h-[34px] rounded-lg bg-[#0AA5CA] px-3 text-[12px] font-semibold text-white hover:opacity-90">
          {t.window.add}
        </button>
      </div>

      <table className="w-full table-fixed border-collapse text-[12px] text-ink">
        <thead className="bg-shell-2 text-[11.5px] font-medium text-ink-dim">
          <tr className="h-8">
            <th className="px-3 text-start">{t.window.name}</th>
            <th className="px-3 text-start">{t.window.model}</th>
            <th className="px-3 text-start">{t.window.ftpUsername}</th>
            <th className="px-3 text-start">{t.window.ftpPassword}</th>
            <th className="w-[112px]" />
          </tr>
        </thead>
        <tbody>
          {rows?.items.map((c) => (
            <tr key={c.id} className="h-8 border-b border-line hover:bg-[#F3F5F7]">
              <td className="truncate px-3">{c.name ?? '-'}</td>
              <td className="truncate px-3 text-ink-dim">{c.modelName}</td>
              <td className="truncate px-3">{c.ftpUsername ?? '-'}</td>
              <td className="px-3">{c.hasFtpPassword ? t.window.stored : '-'}</td>
              <td className="px-2"><div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                <button type="button" onClick={() => openEdit(c)}
                  aria-label={t.window.edit} className="me-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-brand hover:bg-shell-2">{t.window.edit}</button>
                <button type="button" onClick={() => void remove(c)} aria-label={t.groups.menuDelete}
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
          <div role="dialog" aria-modal="true" aria-label={t.window.tabs.cameras} onMouseDown={(e) => e.stopPropagation()}
            className="w-[480px] max-w-[calc(100vw-1rem)] rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <h3 className="mb-3 text-[14px] font-bold text-ink">{editingId ? t.window.edit : t.window.add}</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2 block text-[12px] text-ink-dim">{t.window.model}
                  <select {...register('cameraModelId')} className={field}>
                    {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                  {readError(formState.errors, 'cameraModelId') && (
                    <span className="mt-1 block text-[11px] font-medium text-danger">{readError(formState.errors, 'cameraModelId')}</span>
                  )}
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.name}
                  <input {...register('name')} className={field} />
                </label>
                <label className="flex items-end gap-2 pb-1.5 text-[12px] text-ink">
                  <input type="checkbox" checked={draft.showPiece}
                    onChange={(e) => setValue('showPiece', e.target.checked, { shouldDirty: true })} />
                  {t.window.showPiece}
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.ftpUsername}
                  <input {...register('ftpUsername')} className={field} />
                </label>
                <label className="block text-[12px] text-ink-dim">{t.window.ftpPassword}
                  <input type="password" {...register('ftpPassword')}
                    placeholder={editingId ? t.window.passwordClear : ''} className={field} />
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
