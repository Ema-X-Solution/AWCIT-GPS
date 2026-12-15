'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useRealtime } from '@/lib/realtime';
import { Alert, AlertType } from '@/lib/types';

const TYPES: AlertType[] = ['overspeed', 'geofence_enter', 'geofence_exit'];

export function AlertsPage() {
  const t = useT();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [type, setType] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (type) q.set('type', type);
    if (unreadOnly) q.set('unread', 'true');
    setAlerts(await api<Alert[]>(`/alerts?${q}`));
  }, [type, unreadOnly]);

  useEffect(() => { void load(); }, [load]);
  useRealtime((m) => { if (m.type === 'alert') void load(); });

  async function markAll() { await api('/alerts/read-all', { method: 'POST' }); await load(); }

  return (
    <div className="mx-auto h-full max-w-4xl overflow-y-auto p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-ink">{t.alerts.title}</h1>
        <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-lg bg-shell px-3 py-1.5 text-sm text-ink ring-1 ring-line outline-none focus:ring-brand">
          <option value="">{t.alerts.filterAll}</option>
          {TYPES.map((x) => <option key={x} value={x}>{t.alerts.type[x]}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> {t.alerts.unreadOnly}
        </label>
        <button onClick={markAll} disabled={alerts.length === 0}
          className="ms-auto rounded-lg bg-shell-2 px-3 py-1.5 text-sm font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3 disabled:cursor-not-allowed disabled:opacity-40">{t.alerts.markAll}</button>
      </div>
      {alerts.length === 0 && <p className="py-10 text-center text-ink-dim">{t.alerts.empty}</p>}
      <ul className="space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className={`flex items-center justify-between rounded-xl p-3 ring-1 ${a.readAt ? 'bg-shell ring-line' : 'bg-brand-soft ring-brand/25'}`}>
            <div>
              <div className={`font-bold ${a.readAt ? 'text-ink' : 'text-brand-ink'}`}>{t.alerts.type[a.type]}</div>
              <div className="text-sm text-ink-dim">{a.vehicle.name}{a.vehicle.plate ? ` · ${a.vehicle.plate}` : ''}</div>
            </div>
            <time className="text-xs text-ink-dim">{formatTime(a.occurredAt, t.dateLocale)}</time>
          </li>
        ))}
      </ul>
    </div>
  );
}
