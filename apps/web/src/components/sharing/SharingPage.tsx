'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Share, shareDate, shareUrl } from '@/lib/shares';
import { Geofence, Landmark, Road, Vehicle } from '@/lib/types';
import { CheckIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { RowMenu } from '@/components/ui/RowMenu';
import { Modal } from '@/components/ui/Modal';

interface Account { id: string; email: string; role: 'admin' | 'viewer'; vehicles: number; vehicleIds: string[] }

const field =
  'w-full rounded-xl bg-shell-2 px-3 py-2.5 text-sm text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:ring-2 focus:ring-brand';
const label = 'block text-[12.5px] font-semibold text-ink-dim';
const PAGE = 20;

interface ShareForm {
  name: string; description: string; emails: string; expiresAt: string; active: boolean;
  vehicleIds: string[]; geofenceIds: string[]; landmarkIds: string[]; roadIds: string[];
}

const EMPTY_FORM: ShareForm = {
  name: '', description: '', emails: '', expiresAt: '', active: true,
  vehicleIds: [], geofenceIds: [], landmarkIds: [], roadIds: [],
};

/**
 * A list of things a share covers, drawn the way the platform draws it: a search box, "select all"
 * and "clear all", a checkbox per row, and pages of twenty.
 */
function Picker({ items, chosen, onToggle, searchPlaceholder, selectAll, clearAll, empty }: {
  items: { id: string; name: string; note?: string }[];
  chosen: string[];
  onToggle: (id: string) => void;
  searchPlaceholder: string;
  selectAll: string;
  clearAll: string;
  empty: string;
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return term ? items.filter((i) => i.name.toLowerCase().includes(term)) : items;
  }, [items, q]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const slice = shown.slice((current - 1) * PAGE, current * PAGE);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <button type="button" className="text-[12px] font-semibold text-brand-ink hover:underline"
          onClick={() => shown.forEach((i) => { if (!chosen.includes(i.id)) onToggle(i.id); })}>{selectAll}</button>
        <button type="button" className="text-[12px] font-semibold text-brand-ink hover:underline"
          onClick={() => shown.forEach((i) => { if (chosen.includes(i.id)) onToggle(i.id); })}>{clearAll}</button>
        <div className="relative ms-auto w-48 max-w-full">
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={searchPlaceholder}
            className="w-full rounded-xl bg-shell-2 py-2 pe-9 ps-3 text-sm text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand" />
          <SearchIcon className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
        </div>
      </div>
      <div className="max-h-64 overflow-y-auto rounded-xl ring-1 ring-line">
        {slice.map((item) => (
          <label key={item.id} className="flex cursor-pointer items-center gap-2 border-b border-line/60 px-3 py-2 text-[13px] text-ink last:border-b-0 hover:bg-shell-2">
            <input type="checkbox" className="size-4 accent-brand" checked={chosen.includes(item.id)} onChange={() => onToggle(item.id)} />
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            {item.note && <span className="shrink-0 text-[11.5px] text-ink-dim">{item.note}</span>}
          </label>
        ))}
        {slice.length === 0 && <p className="px-3 py-8 text-center text-[12.5px] text-ink-dim">{empty}</p>}
      </div>
      <div className="flex items-center justify-end gap-2 text-[12px] text-ink-dim">
        <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}
          className="rounded-lg px-2 py-1 ring-1 ring-line disabled:opacity-40">‹</button>
        <span>{current} / {pages}</span>
        <button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)}
          className="rounded-lg px-2 py-1 ring-1 ring-line disabled:opacity-40">›</button>
      </div>
    </div>
  );
}

/**
 * The sharing screen, laid out the way the platform has it: one row per link, a vehicle filter and
 * a search box above the table, and the add button on its own.
 */
export function SharingPage() {
  const t = useT();
  const [rows, setRows] = useState<Share[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [roads, setRoads] = useState<Road[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'links' | 'accounts'>('links');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<Share | null>(null);
  /** The share dialog: closed, creating, or editing one row. */
  const [dialog, setDialog] = useState<{ mode: 'create' | 'edit'; share?: Share } | null>(null);
  const [dialogTab, setDialogTab] = useState<'main' | 'devices' | 'zones' | 'landmarks' | 'roads'>('main');
  const [form, setForm] = useState<ShareForm>(EMPTY_FORM);

  const load = useCallback(async () => {
    const query = new URLSearchParams();
    if (vehicleId) query.set('vehicleId', vehicleId);
    if (q.trim()) query.set('q', q.trim());
    setRows(await api<Share[]>(`/shares?${query}`));
  }, [vehicleId, q]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => undefined); }, []);
  useEffect(() => { api<Geofence[]>('/geofences').then(setGeofences).catch(() => undefined); }, []);
  useEffect(() => { api<Landmark[]>('/landmarks').then(setLandmarks).catch(() => undefined); }, []);
  useEffect(() => { api<Road[]>('/roads').then(setRoads).catch(() => undefined); }, []);
  const loadAccounts = useCallback(async () => { setAccounts(await api<Account[]>('/users')); }, []);
  useEffect(() => { if (tab === 'accounts') void loadAccounts(); }, [tab, loadAccounts]);

  function editAccount(a: Account) { setEditing(a); setChosen(a.vehicleIds ?? []); }

  async function saveAccount() {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/users/${editing.id}/vehicles`, { method: 'PUT', body: JSON.stringify({ vehicleIds: chosen }) });
      setEditing(null);
      await loadAccounts();
    } finally { setBusy(false); }
  }

  async function copy(row: Share) {
    try {
      await navigator.clipboard.writeText(shareUrl(row.path));
      setCopied(row.id);
      setTimeout(() => setCopied((c) => (c === row.id ? null : c)), 1800);
    } catch { setCopied(null); }
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setDialogTab('main');
    setDialog({ mode: 'create' });
  }

  function openEdit(row: Share) {
    setForm({
      name: row.name,
      description: row.description ?? '',
      emails: row.emails ?? '',
      expiresAt: row.expiresAt ? row.expiresAt.slice(0, 10) : '',
      active: row.active,
      vehicleIds: row.vehicleIds ?? [],
      geofenceIds: row.geofenceIds ?? [],
      landmarkIds: row.landmarkIds ?? [],
      roadIds: row.roadIds ?? [],
    });
    setDialogTab('main');
    setDialog({ mode: 'edit', share: row });
  }

  function toggleIn(key: 'vehicleIds' | 'geofenceIds' | 'landmarkIds' | 'roadIds', id: string) {
    setForm((f) => ({ ...f, [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] }));
  }

  /** Saves the share form: the same fields the platform's share dialog has, in both modes. */
  async function saveShare() {
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      const body = JSON.stringify({
        name: form.name.trim(),
        description: form.description.trim() || null,
        emails: form.emails.trim() || null,
        expiresAt: form.expiresAt || null,
        active: form.active,
        vehicleIds: form.vehicleIds,
        geofenceIds: form.geofenceIds,
        landmarkIds: form.landmarkIds,
        roadIds: form.roadIds,
      });
      if (dialog?.mode === 'edit' && dialog.share) {
        await api(`/shares/${dialog.share.id}`, { method: 'PATCH', body });
      } else {
        await api('/shares', { method: 'POST', body });
      }
      setDialog(null);
      await load();
    } finally { setBusy(false); }
  }

  /** The delete action: the row is removed for good, after the confirmation. */
  async function removeShare() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/shares/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      await load();
    } finally { setBusy(false); }
  }

  const dialogTabs: { key: 'main' | 'devices' | 'zones' | 'landmarks' | 'roads'; label: string }[] = [
    { key: 'main', label: t.share.tabMain },
    { key: 'devices', label: t.share.tabDevices },
    { key: 'zones', label: t.share.tabZones },
    { key: 'landmarks', label: t.share.tabLandmarks },
    { key: 'roads', label: t.share.tabRoads },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h1 className="text-[17px] font-bold text-ink">{t.share.title}</h1>
        {tab === 'links' && (
          <button type="button" onClick={openCreate}
            className="grid size-9 place-items-center rounded-xl bg-brand text-white shadow-sm transition hover:brightness-110"
            aria-label={t.share.add} title={t.share.add}>
            <PlusIcon className="size-4" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 border-b border-line px-4">
        {(['links', 'accounts'] as const).map((key) => (
          <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold transition ${
              tab === key ? 'border-brand text-brand-ink' : 'border-transparent text-ink-dim hover:text-ink'}`}>
            {key === 'links' ? t.share.tabLinks : t.share.tabAccounts}
          </button>
        ))}
      </div>

      {tab === 'links' && (<>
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
                  <span className="mt-0.5 block text-[11.5px] font-normal text-ink-dim">
                    {row.vehicles?.length
                      ? row.vehicles.map((v) => v.name).join(' · ')
                      : row.vehicleName}
                  </span>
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
                  <div className="flex items-center justify-end gap-1">
                    <RowMenu label={t.share.rowActions} soonLabel={t.nav.soon}
                      items={[
                        { key: 'edit', label: t.share.rowEdit, icon: 'edit', onSelect: () => openEdit(row) },
                        { key: 'preview', label: t.share.rowPreview, icon: 'follow', onSelect: () => window.open(shareUrl(row.path), '_blank', 'noopener') },
                        { key: 'delete', label: t.share.rowDelete, icon: 'alerts', onSelect: () => setDeleting(row) },
                      ]} />
                  </div>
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
      </>)}

      {tab === 'accounts' && (
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
          <p className="mb-3 text-[12.5px] text-ink-dim">{t.share.accountsHint}</p>
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line text-ink-dim">
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.email}</th>
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.role}</th>
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.vehiclesCount}</th>
                <th className="w-24 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-b border-line/70 hover:bg-shell-2">
                  <td className="px-2 py-2.5 font-semibold text-ink" dir="ltr">{a.email}</td>
                  <td className="px-2 py-2.5 text-ink-dim">{a.role === 'admin' ? t.share.adminRole : t.share.viewerRole}</td>
                  <td className="px-2 py-2.5 text-ink">{a.vehicles || t.share.noVehicles}</td>
                  <td className="px-2 py-2.5 text-end">
                    {a.role !== 'admin' && (
                      <button type="button" onClick={() => editAccount(a)}
                        className="rounded-lg px-2 py-1 text-[12px] font-semibold text-brand-ink hover:bg-brand-soft">
                        {t.share.edit}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!dialog} title={t.share.addTitle} onClose={() => setDialog(null)} closeLabel={t.share.cancel} width="max-w-xl">
        <div className="space-y-3">
          <div className="flex items-center gap-1 border-b border-line">
            {dialogTabs.map((d) => (
              <button key={d.key} type="button" onClick={() => setDialogTab(d.key)} aria-pressed={dialogTab === d.key}
                className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold transition ${
                  dialogTab === d.key ? 'border-brand text-brand-ink' : 'border-transparent text-ink-dim hover:text-ink'}`}>
                {d.label}
              </button>
            ))}
          </div>

          {dialogTab === 'main' && (<>
            <label className="flex items-center justify-end gap-2">
              <span className={label}>{t.share.active}</span>
              <input type="checkbox" className="size-4 accent-brand" checked={form.active}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.expiresLabelPlain}</span>
              <input type="date" value={form.expiresAt} onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
                className={field} dir="ltr" />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.nameLabel}</span>
              <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className={field} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.description}</span>
              <textarea rows={3} value={form.description} placeholder={t.share.descriptionPlaceholder}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className={field} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.emails}</span>
              <input value={form.emails} placeholder={t.share.emailsPlaceholder} dir="ltr"
                onChange={(e) => setForm((f) => ({ ...f, emails: e.target.value }))} className={field} />
              <span className="block text-[11.5px] text-ink-dim">{t.share.emailsHint}</span>
            </label>
          </>)}

          {dialogTab === 'devices' && (
            <Picker items={vehicles.map((v) => ({ id: v.id, name: v.name, note: v.plate ?? undefined }))}
              chosen={form.vehicleIds} onToggle={(id) => toggleIn('vehicleIds', id)}
              searchPlaceholder={t.share.search} selectAll={t.share.selectAll} clearAll={t.share.clearAll}
              empty={t.share.empty} />
          )}

          {dialogTab === 'zones' && (
            <Picker items={geofences.map((g) => ({ id: g.id, name: g.name }))}
              chosen={form.geofenceIds} onToggle={(id) => toggleIn('geofenceIds', id)}
              searchPlaceholder={t.share.search} selectAll={t.share.selectAll} clearAll={t.share.clearAll}
              empty={t.share.empty} />
          )}

          {dialogTab === 'landmarks' && (
            <Picker items={landmarks.map((l) => ({ id: l.id, name: l.name, note: l.description ?? undefined }))}
              chosen={form.landmarkIds} onToggle={(id) => toggleIn('landmarkIds', id)}
              searchPlaceholder={t.share.search} selectAll={t.share.selectAll} clearAll={t.share.clearAll}
              empty={t.share.empty} />
          )}

          {dialogTab === 'roads' && (
            <Picker items={roads.map((r) => ({ id: r.id, name: r.name, note: `${r.points?.length ?? 0}` }))}
              chosen={form.roadIds} onToggle={(id) => toggleIn('roadIds', id)}
              searchPlaceholder={t.share.search} selectAll={t.share.selectAll} clearAll={t.share.clearAll}
              empty={t.share.empty} />
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setDialog(null)}
              className="rounded-xl bg-shell-2 px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line">{t.share.cancel}</button>
            <button type="button" disabled={busy || !form.name.trim()} onClick={saveShare}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t.share.save}</button>
          </div>
        </div>
      </Modal>

      <Modal open={!!deleting} title={t.share.deleteTitle} onClose={() => setDeleting(null)} closeLabel={t.share.cancel}>
        <div className="space-y-4">
          <p className="text-[13px] text-ink">{t.share.deleteBody}</p>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setDeleting(null)}
              className="rounded-xl bg-shell-2 px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line">{t.share.cancel}</button>
            <button type="button" disabled={busy} onClick={removeShare}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t.share.confirm}</button>
          </div>
        </div>
      </Modal>

      <Modal open={!!editing} title={editing?.email ?? ''} onClose={() => setEditing(null)} closeLabel={t.share.cancel}>
        <div className="space-y-3">
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl bg-shell-2 p-2 ring-1 ring-line">
            {vehicles.map((v) => (
              <label key={v.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-ink hover:bg-shell-3">
                <input type="checkbox" className="size-4 accent-brand" checked={(chosen ?? []).includes(v.id)}
                  onChange={(e) => setChosen((c) => (e.target.checked ? [...c, v.id] : c.filter((x) => x !== v.id)))} />
                {v.name}
              </label>
            ))}
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditing(null)}
              className="rounded-xl bg-shell-2 px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line">{t.share.cancel}</button>
            <button type="button" disabled={busy} onClick={saveAccount}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t.share.saveAccounts}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
