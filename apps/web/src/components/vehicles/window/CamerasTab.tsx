'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { SearchIcon, TrashIcon } from '../../ui/icons';
import { usePaged } from './usePaged';

interface Camera { id: string; vehicleId: string; cameraModelId: string; modelName: string; name: string | null; showPiece: boolean; ftpUsername: string | null; hasFtpPassword: boolean; createdAt: string }
interface CameraModel { id: string; name: string }

type Draft = { id?: string; cameraModelId: string; name: string; showPiece: boolean; ftpUsername: string; ftpPassword: string };

/** «كاميرات»: the cameras fitted to this vehicle. The stored password never comes back, only whether one exists. */
export function CamerasTab({ vehicleId }: { vehicleId: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { rows, page, setPage, loading, failed, reload } = usePaged<Camera>(`/vehicles/${vehicleId}/cameras`, query);
  const [models, setModels] = useState<CameraModel[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    api<CameraModel[] | { items: CameraModel[] }>('/camera-models')
      .then((r) => setModels(Array.isArray(r) ? r : r.items))
      .catch(() => setModels([]));
  }, []);

  const save = async () => {
    if (!draft || !draft.cameraModelId) return;
    const body = {
      cameraModelId: draft.cameraModelId, name: draft.name || undefined, showPiece: draft.showPiece,
      ftpUsername: draft.ftpUsername || undefined,
      ...(draft.id ? { ftpPassword: draft.ftpPassword } : draft.ftpPassword ? { ftpPassword: draft.ftpPassword } : {}),
    };
    if (draft.id) await api(`/vehicles/${vehicleId}/cameras/${draft.id}`, { method: 'PATCH', body: JSON.stringify(body) });
    else await api(`/vehicles/${vehicleId}/cameras`, { method: 'POST', body: JSON.stringify(body) });
    setDraft(null);
    reload();
  };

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
        <button type="button" onClick={() => setDraft({ cameraModelId: models[0]?.id ?? '', name: '', showPiece: true, ftpUsername: '', ftpPassword: '' })}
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
                <button type="button" onClick={() => setDraft({ id: c.id, cameraModelId: c.cameraModelId, name: c.name ?? '', showPiece: c.showPiece, ftpUsername: c.ftpUsername ?? '', ftpPassword: '' })}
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

      {draft && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setDraft(null)}>
          <div role="dialog" aria-modal="true" aria-label={t.window.tabs.cameras} onMouseDown={(e) => e.stopPropagation()}
            className="w-[480px] max-w-[calc(100vw-1rem)] rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <h3 className="mb-3 text-[14px] font-bold text-ink">{draft.id ? t.window.edit : t.window.add}</h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 block text-[12px] text-ink-dim">{t.window.model}
                <select value={draft.cameraModelId} onChange={(e) => setDraft({ ...draft, cameraModelId: e.target.value })} className={field}>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <label className="block text-[12px] text-ink-dim">{t.window.name}
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
              </label>
              <label className="flex items-end gap-2 pb-1.5 text-[12px] text-ink">
                <input type="checkbox" checked={draft.showPiece} onChange={(e) => setDraft({ ...draft, showPiece: e.target.checked })} />
                {t.window.showPiece}
              </label>
              <label className="block text-[12px] text-ink-dim">{t.window.ftpUsername}
                <input value={draft.ftpUsername} onChange={(e) => setDraft({ ...draft, ftpUsername: e.target.value })} className={field} />
              </label>
              <label className="block text-[12px] text-ink-dim">{t.window.ftpPassword}
                <input type="password" value={draft.ftpPassword} onChange={(e) => setDraft({ ...draft, ftpPassword: e.target.value })}
                  placeholder={draft.id ? t.window.passwordClear : ''} className={field} />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setDraft(null)}
                className="h-[34px] rounded-lg border border-line px-3 text-[12.5px] font-semibold text-ink hover:bg-shell-2">{t.common.cancel}</button>
              <button type="button" onClick={() => void save()}
                className="h-[34px] rounded-lg bg-[#0AA5CA] px-3 text-[12.5px] font-semibold text-white hover:opacity-90">{t.common.save}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
