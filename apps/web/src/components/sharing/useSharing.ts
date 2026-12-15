'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Share, shareUrl } from '@/lib/shares';
import { Geofence, Landmark, Road, Vehicle } from '@/lib/types';

interface Account { id: string; email: string; role: 'admin' | 'viewer'; vehicles: number; vehicleIds: string[] }
interface ShareForm {
  name: string; description: string; emails: string; expiresAt: string; active: boolean;
  vehicleIds: string[]; geofenceIds: string[]; landmarkIds: string[]; roadIds: string[];
}

const EMPTY_FORM: ShareForm = {
  name: '', description: '', emails: '', expiresAt: '', active: true,
  vehicleIds: [], geofenceIds: [], landmarkIds: [], roadIds: [],
};

export function useSharing() {
  const t = useT();
  const [failed, setFailed] = useState(false);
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
  /** The new-account form in the accounts tab: null while it is closed. */
  const [newAccount, setNewAccount] = useState<{ email: string; password: string; role: 'admin' | 'viewer' } | null>(null);
  /** The sentence the accounts tab shows when the api refuses a create or a role change. */
  const [accountError, setAccountError] = useState('');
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

  useEffect(() => { void load().catch(() => setFailed(true)); }, [load]);
  useEffect(() => { api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => setFailed(true)); }, []);
  useEffect(() => { api<Geofence[]>('/geofences').then(setGeofences).catch(() => setFailed(true)); }, []);
  useEffect(() => { api<Landmark[]>('/landmarks').then(setLandmarks).catch(() => setFailed(true)); }, []);
  useEffect(() => { api<Road[]>('/roads').then(setRoads).catch(() => setFailed(true)); }, []);
  const loadAccounts = useCallback(async () => { setAccounts(await api<Account[]>('/users')); }, []);
  useEffect(() => { if (tab === 'accounts') void loadAccounts().catch(() => setFailed(true)); }, [tab, loadAccounts]);

  function editAccount(a: Account) { setEditing(a); setChosen(a.vehicleIds ?? []); }

  async function saveAccount() {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/users/${editing.id}/vehicles`, { method: 'PUT', body: JSON.stringify({ vehicleIds: chosen }) });
      setEditing(null);
      await loadAccounts();
    } catch { setFailed(true); } finally { setBusy(false); }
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
    } catch { setFailed(true); } finally { setBusy(false); }
  }

  /** The delete action: the row is removed for good, after the confirmation. */
  async function removeShare() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/shares/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      await load();
    } catch { setFailed(true); } finally { setBusy(false); }
  }

  /** Creates an account. The password is hashed by the api and never kept in the browser. */
  async function createAccount() {
    if (!newAccount) return;
    setBusy(true); setAccountError('');
    try {
      await api('/users', { method: 'POST', body: JSON.stringify(newAccount) });
      setNewAccount(null);
      await loadAccounts();
    } catch (e) {
      setAccountError((e as { status?: number }).status === 409 ? t.share.emailTaken : t.share.emailTaken);
    } finally { setBusy(false); }
  }

  /** Changes a role. The api refuses to demote the last admin, and that is what the sentence says. */
  async function changeRole(a: Account, role: 'admin' | 'viewer') {
    setBusy(true); setAccountError('');
    try {
      await api(`/users/${a.id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
      await loadAccounts();
    } catch { setAccountError(t.share.lastAdmin); } finally { setBusy(false); }
  }

  const dialogTabs: { key: 'main' | 'devices' | 'zones' | 'landmarks' | 'roads'; label: string }[] = [
    { key: 'main', label: t.share.tabMain },
    { key: 'devices', label: t.share.tabDevices },
    { key: 'zones', label: t.share.tabZones },
    { key: 'landmarks', label: t.share.tabLandmarks },
    { key: 'roads', label: t.share.tabRoads },
  ];

  return {
    t, rows, vehicles, geofences, landmarks, roads,
    vehicleId, setVehicleId, q, setQ, copied, busy,
    tab, setTab, accounts, editing, setEditing, chosen,
    setChosen, deleting, setDeleting, dialog, setDialog, dialogTab,
    setDialogTab, form, setForm, editAccount, saveAccount, copy,
    openCreate, openEdit, toggleIn, saveShare, removeShare, dialogTabs,
    newAccount, setNewAccount, accountError, setAccountError, createAccount, changeRole,
    failed,
  };
}
