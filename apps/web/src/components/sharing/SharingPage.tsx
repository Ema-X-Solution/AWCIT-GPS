'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Share, shareDate, shareUrl } from '@/lib/shares';
import { Vehicle } from '@/lib/types';
import { CheckIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';

const field =
  'w-full rounded-xl bg-shell-2 px-3 py-2.5 text-sm text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:ring-2 focus:ring-brand';
const label = 'block text-[12.5px] font-semibold text-ink-dim';

/**
 * The sharing screen, laid out the way the platform has it: one row per link, a vehicle filter and
 * a search box above the table, and the add button on its own.
 */
export function SharingPage() {
  const t = useT();
  const [rows, setRows] = useState<Share[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ vehicleId: '', name: '', expiresAt: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const query = new URLSearchParams();
    if (vehicleId) query.set('vehicleId', vehicleId);
    if (q.trim()) query.set('q', q.trim());
    setRows(await api<Share[]>(`/shares?${query}`));
  }, [vehicleId, q]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => undefined); }, []);

  async function copy(row: Share) {
    try {
      await navigator.clipboard.writeText(shareUrl(row.path));
      setCopied(row.id);
      setTimeout(() => setCopied((c) => (c === row.id ? null : c)), 1800);
    } catch { setCopied(null); }
  }

  async function revoke(row: Share) {
    await api(`/shares/${row.id}`, { method: 'DELETE' });
    await load();
  }

  async function save() {
    if (!form.vehicleId || !form.name.trim()) return;
    setBusy(true);
    try {
      await api(`/vehicles/${form.vehicleId}/shares`, {
        method: 'POST',
        body: JSON.stringify({ name: form.name.trim(), expiresAt: form.expiresAt || null }),
      });
      setAdding(false);
      setForm({ vehicleId: '', name: '', expiresAt: '' });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h1 className="text-[17px] font-bold text-ink">{t.share.title}</h1>
        <button type="button" onClick={() => setAdding(true)}
          className="grid size-9 place-items-center rounded-xl bg-brand text-white shadow-sm transition hover:brightness-110"
          aria-label={t.share.add} title={t.share.add}>
          <PlusIcon className="size-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}
          className="min-w-44 rounded-xl bg-shell-2 px-3 py-2 text-sm text-ink ring-1 ring-line outline-none focus:ring-brand">
          <option value="">{t.share.chooseDevice}</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <div className="relative ms-auto w-64 max-w-full">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.share.search}
            className="w-full rounded-xl bg-shell-2 py-2 pe-9 ps-3 text-sm text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand" />
          <SearchIcon className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-ink-dim">
              <th className="w-10 px-2 py-2.5"><span className="sr-only">{t.share.active}</span></th>
              <th className="px-2 py-2.5 text-start font-semibold">{t.share.active}</th>
              <th className="px-2 py-2.5 text-start font-semibold">{t.share.name}</th>
              <th className="px-2 py-2.5 text-start font-semibold">{t.share.link}</th>
              <th className="px-2 py-2.5 text-start font-semibold">{t.share.ended}</th>
              <th className="px-2 py-2.5 text-start font-semibold">{t.share.expires}</th>
              <th className="w-28 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line/70 hover:bg-shell-2">
                <td className="px-2 py-2.5"><input type="checkbox" className="size-4 accent-brand" readOnly checked={row.active} /></td>
                <td className="px-2 py-2.5">
                  {row.active ? <CheckIcon className="size-4 text-emerald-500" /> : <span className="text-ink-dim">—</span>}
                </td>
                <td className="px-2 py-2.5 font-semibold text-ink">
                  {row.name}
                  <span className="mt-0.5 block text-[11.5px] font-normal text-ink-dim">{row.vehicleName}</span>
                </td>
                <td className="px-2 py-2.5">
                  <button type="button" onClick={() => copy(row)}
                    className="max-w-[16rem] truncate rounded-lg bg-shell-2 px-2 py-1 text-start text-[12px] text-brand-ink ring-1 ring-line hover:bg-shell-3"
                    title={shareUrl(row.path)}>
                    {copied === row.id ? t.share.copied : shareUrl(row.path)}
                  </button>
                </td>
                <td className="px-2 py-2.5 text-ink-dim">{row.expired ? t.share.yes : t.share.no}</td>
                <td className="px-2 py-2.5 text-ink">{row.expiresAt ? shareDate(row.expiresAt) : t.share.noExpiry}</td>
                <td className="px-2 py-2.5 text-end">
                  {row.active && (
                    <button type="button" onClick={() => revoke(row)}
                      className="rounded-lg px-2 py-1 text-[12px] font-semibold text-red-500 hover:bg-red-500/10">
                      {t.share.revoke}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <div className="grid place-items-center gap-3 py-16 text-center text-ink-dim">
            <SearchIcon className="size-10 opacity-40" />
            <p className="text-[13px]">{t.share.empty}</p>
          </div>
        )}
      </div>

      <Modal open={adding} title={t.share.addTitle} onClose={() => setAdding(false)} closeLabel={t.share.cancel}>
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className={label}>{t.share.device}</span>
            <select value={form.vehicleId} onChange={(e) => setForm((f) => ({ ...f, vehicleId: e.target.value }))} className={field}>
              <option value="">{t.share.chooseDevice}</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className={label}>{t.share.nameLabel}</span>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className={field} />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t.share.expiresLabel}</span>
            <input type="date" value={form.expiresAt} onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))} className={field} dir="ltr" />
          </label>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setAdding(false)}
              className="rounded-xl bg-shell-2 px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line">{t.share.cancel}</button>
            <button type="button" disabled={busy || !form.vehicleId || !form.name.trim()} onClick={save}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t.share.save}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
