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
        <h1 className="text-xl font-bold text-white">{t.alerts.title}</h1>
        <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-lg border border-navy-700 bg-navy-900 px-3 py-1.5 text-sm">
          <option value="">{t.alerts.filterAll}</option>
          {TYPES.map((x) => <option key={x} value={x}>{t.alerts.type[x]}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> {t.alerts.unreadOnly}
        </label>
        <button onClick={markAll} className="ms-auto rounded-lg bg-navy-800 px-3 py-1.5 text-sm hover:bg-navy-700">{t.alerts.markAll}</button>
      </div>
      {alerts.length === 0 && <p className="py-10 text-center text-silver-dim">{t.alerts.empty}</p>}
      <ul className="space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className={`flex items-center justify-between rounded-xl border p-3 ${a.readAt ? 'border-navy-800 bg-navy-900' : 'border-gold/50 bg-navy-800'}`}>
            <div>
              <div className={`font-bold ${a.readAt ? 'text-silver' : 'text-gold'}`}>{t.alerts.type[a.type]}</div>
              <div className="text-sm">{a.vehicle.name}{a.vehicle.plate ? ` · ${a.vehicle.plate}` : ''}</div>
            </div>
            <time className="text-xs text-silver-dim">{formatTime(a.occurredAt, t.dateLocale)}</time>
          </li>
        ))}
      </ul>
    </div>
  );
}
