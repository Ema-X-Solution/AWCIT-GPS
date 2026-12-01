'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { t } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';
import { DevicesPanel } from './DevicesPanel';
import { VehiclesPanel } from './VehiclesPanel';

export function SettingsPage() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const isAdmin = tokenRole() === 'admin';

  const load = useCallback(async () => {
    setVehicles(await api<Vehicle[]>('/vehicles'));
    if (isAdmin) setDevices(await api<Device[]>('/devices'));
  }, [isAdmin]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mx-auto h-full max-w-4xl space-y-8 overflow-y-auto p-4">
      <h1 className="text-xl font-bold text-white">{t.settings.title}</h1>
      <VehiclesPanel vehicles={vehicles} isAdmin={isAdmin} onChange={load} />
      {isAdmin ? <DevicesPanel devices={devices} vehicles={vehicles} onChange={load} /> : <p className="text-sm text-silver-dim">{t.settings.adminOnly}</p>}
    </div>
  );
}
