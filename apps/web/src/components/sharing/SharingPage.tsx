'use client';
import { LoadError } from '@/components/ui/LoadError';
import { tokenRole } from '@/lib/auth';
import { useSharing } from './useSharing';
import { useCallback, useMemo, useState } from 'react';
import { useMe } from '@/lib/use-me';
import { PasswordDialog } from '@/components/account/PasswordDialog';
import type { PasswordTarget } from '@/components/account/usePasswordForm';

import { shareDate, shareUrl } from '@/lib/shares';

import { CheckIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { RowMenu } from '@/components/ui/RowMenu';
import { Modal } from '@/components/ui/Modal';
import { TabStrip } from '@/components/ui/TabStrip';
import { FormActions } from '@/components/ui/form';

const field =
  'w-full rounded-xl bg-shell-2 px-3 py-2.5 text-sm text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:ring-2 focus:ring-brand';
const label = 'block text-[12.5px] font-semibold text-ink-dim';
const PAGE = 20;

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
  const {
    t, rows, vehicles, geofences, landmarks, roads,
    vehicleId, setVehicleId, q, setQ, copied, busy,
    tab, setTab, accounts, editing, setEditing, chosen,
    setChosen, deleting, setDeleting, dialog, setDialog, dialogTab,
    setDialogTab, form, setForm, editAccount, saveAccount, copy,
    openCreate, openEdit, toggleIn, saveShare, removeShare, dialogTabs, createdLink, setCreatedLink,
    newAccount, setNewAccount, accountError, createAccount, changeRole, deleteAccount,
    failed, accountStore, shareSubmitting,
  } = useSharing();
  const accountForm = accountStore;
  const me = useMe();
  const [resetting, setResetting] = useState<PasswordTarget | null>(null);
  const closeReset = useCallback(() => setResetting(null), []);
  // The links and the account permissions are an admin screen: the api refuses a viewer's writes and
  // hides the data behind that, so the screen says so instead of showing an error box.
  if (tokenRole() !== 'admin') {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-shell p-6">
        <div role="alert" className="max-w-sm rounded-2xl bg-shell p-6 text-center shadow-sm ring-1 ring-line">
          <h1 className="text-[17px] font-bold text-ink">{t.share.title}</h1>
          <p className="mt-2 text-sm text-ink-dim">{t.share.noAccess}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      {failed && <LoadError />}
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
      {createdLink && (
        <div role="status" className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-shell-2 px-3 py-2 ring-1 ring-line">
          <span className="text-[12.5px] font-semibold text-ink">{t.share.newLink}</span>
          <button type="button" title={createdLink}
            onClick={() => { void navigator.clipboard.writeText(createdLink).catch(() => undefined); }}
            className="max-w-[24rem] truncate rounded-lg bg-shell px-2 py-1 text-start text-[12px] text-brand-ink ring-1 ring-line hover:bg-shell-3">
            {createdLink}
          </button>
          <button type="button" onClick={() => setCreatedLink(null)}
            className="rounded-lg px-2 py-1 text-[12px] text-ink-dim ring-1 ring-line hover:bg-shell-3">
            {t.share.cancel}
          </button>
        </div>
      )}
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
              <th className="w-10 px-2 py-2.5" aria-label={t.share.active} />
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
                  {row.path ? (
                    <button type="button" onClick={() => copy(row)}
                      className="max-w-[16rem] truncate rounded-lg bg-shell-2 px-2 py-1 text-start text-[12px] text-brand-ink ring-1 ring-line hover:bg-shell-3"
                      title={shareUrl(row.path)}>
                      {copied === row.id ? t.share.copied : shareUrl(row.path)}
                    </button>
                  ) : (
                    <span className="text-[12px] text-ink-dim">{t.share.linkShownOnce}</span>
                  )}
                </td>
                <td className="px-2 py-2.5 text-ink-dim">{row.expired ? t.share.yes : t.share.no}</td>
                <td className="px-2 py-2.5 text-ink">{row.expiresAt ? shareDate(row.expiresAt) : t.share.noExpiry}</td>
                <td className="px-2 py-2.5 text-end">
                  <div className="flex items-center justify-end gap-1">
                    <RowMenu label={t.share.rowActions} soonLabel={t.nav.soon}
                      items={[
                        { key: 'edit', label: t.share.rowEdit, icon: 'edit', onSelect: () => openEdit(row) },
                        ...(row.path ? [{ key: 'preview', label: t.share.rowPreview, icon: 'follow' as const, onSelect: () => window.open(shareUrl(row.path as string), '_blank', 'noopener') }] : []),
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
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="text-[12.5px] text-ink-dim">{t.share.accountsHint}</p>
            <button type="button"
              onClick={() => {
                if (newAccount) { setNewAccount(null); return; }
                // Opening the block starts on an empty account, not on whatever was typed last time.
                accountForm.reset({ email: '', password: '', role: 'viewer' });
                setNewAccount({ email: '', password: '', role: 'viewer' });
              }}
              className="ms-auto rounded-lg bg-brand px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
              {t.share.newAccount}
            </button>
          </div>
          {newAccount && (
            <form onSubmit={(e) => { e.preventDefault(); void createAccount(); }}
              className="mb-3 flex flex-wrap items-end gap-2 rounded-xl bg-shell-2 p-3 ring-1 ring-line">
              <label className="flex flex-col gap-1 text-xs text-ink-dim">{t.share.accountEmail}
                <input required type="email" dir="ltr" autoComplete="off" {...accountForm.register('email')}
                  className="h-9 rounded-lg bg-shell px-2 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-brand" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-dim">{t.share.accountPassword}
                <input required type="password" minLength={8} dir="ltr" autoComplete="new-password" {...accountForm.register('password')}
                  className="h-9 rounded-lg bg-shell px-2 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-brand" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-dim">{t.share.accountRole}
                <select {...accountForm.register('role')}
                  className="h-9 rounded-lg bg-shell px-2 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-brand">
                  <option value="viewer">{t.share.viewerRole}</option>
                  <option value="admin">{t.share.adminRole}</option>
                </select>
              </label>
              <button type="submit" disabled={accountForm.formState.isSubmitting}
                className="h-9 rounded-lg bg-brand px-4 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
                {t.share.createAccount}
              </button>
            </form>
          )}
          {accountError && <p className="mb-2 text-[12.5px] font-semibold text-red-500">{accountError}</p>}
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line text-ink-dim">
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.email}</th>
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.role}</th>
                <th className="px-2 py-2.5 text-start font-semibold">{t.share.vehiclesCount}</th>
                <th className="w-56 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-b border-line/70 hover:bg-shell-2">
                  <td className="px-2 py-2.5 font-semibold text-ink" dir="ltr">{a.email}</td>
                  <td className="px-2 py-2.5 text-ink-dim">
                    <select value={a.role} disabled={busy} aria-label={t.share.accountRole}
                      onChange={(e) => void changeRole(a, e.target.value as 'admin' | 'viewer')}
                      className="h-8 rounded-lg bg-shell px-2 text-[12.5px] text-ink outline-none ring-1 ring-line focus:ring-brand">
                      <option value="viewer">{t.share.viewerRole}</option>
                      <option value="admin">{t.share.adminRole}</option>
                    </select>
                  </td>
                  <td className="px-2 py-2.5 text-ink">{a.vehicles || t.share.noVehicles}</td>
                  <td className="px-2 py-2.5 text-end">
                    {a.id !== me?.id && (
                      <button type="button" onClick={() => setResetting(a)}
                        className="rounded-lg px-2 py-1 text-[12px] font-semibold text-brand-ink hover:bg-brand-soft">
                        {t.account.resetPassword}
                      </button>
                    )}
                    {a.id !== me?.id && (
                      <button type="button" disabled={busy}
                        onClick={() => { if (window.confirm(t.share.deleteAccountConfirm)) void deleteAccount(a); }}
                        className="rounded-lg px-2 py-1 text-[12px] font-semibold text-danger hover:bg-shell-2">
                        {t.share.deleteAccount}
                      </button>
                    )}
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

      {resetting && <PasswordDialog account={resetting} onClose={closeReset} />}

      <Modal open={!!dialog} title={t.share.addTitle} onClose={() => setDialog(null)} closeLabel={t.share.cancel} width="max-w-xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void saveShare(); }}>
          {/* The same band the other two dialogs draw, flush with the dialog's edges: the body's own
              padding is taken back so the strip sits under the header like theirs does. */}
          <TabStrip tabs={dialogTabs} active={dialogTab} onChange={setDialogTab} columns={5} phoneColumns={3} className="-mx-4 -mt-4" />

          {dialogTab === 'main' && (<>
            <label className="flex items-center justify-end gap-2">
              <span className={label}>{t.share.active}</span>
              <input type="checkbox" className="size-4 accent-brand" checked={form.active}
                onChange={(e) => setForm({ active: e.target.checked })} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.expiresLabelPlain}</span>
              <input type="date" value={form.expiresAt} onChange={(e) => setForm({ expiresAt: e.target.value })}
                className={field} dir="ltr" />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.nameLabel}</span>
              <input value={form.name} onChange={(e) => setForm({ name: e.target.value })} className={field} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.description}</span>
              <textarea rows={3} value={form.description} placeholder={t.share.descriptionPlaceholder}
                onChange={(e) => setForm({ description: e.target.value })} className={field} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t.share.emails}</span>
              <input value={form.emails} placeholder={t.share.emailsPlaceholder} dir="ltr"
                onChange={(e) => setForm({ emails: e.target.value })} className={field} />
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

          {/* Save at the start edge, cancel at the end: the shared row, in the dialog's own padding. */}
          <div className="pt-1">
            <FormActions submitLabel={t.share.save} cancelLabel={t.share.cancel} onCancel={() => setDialog(null)}
              submitting={shareSubmitting} />
          </div>
        </form>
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
          <div className="pt-1">
            <FormActions submitLabel={t.share.saveAccounts} cancelLabel={t.share.cancel}
              onCancel={() => setEditing(null)} submitting={busy} />
          </div>
        </div>
      </Modal>
    </div>
  );
}
