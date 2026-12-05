'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { Device, Vehicle } from '@/lib/types';
import { DevicesPanel } from './DevicesPanel';
import { VehiclesPanel } from './VehiclesPanel';

export function SettingsPage() {
  const t = useT();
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
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-white">{t.settings.title}</h1>
        <LanguageSwitcher />
      </div>
      <VehiclesPanel vehicles={vehicles} isAdmin={isAdmin} onChange={load} />
      {isAdmin ? <DevicesPanel devices={devices} vehicles={vehicles} onChange={load} /> : <p className="text-sm text-silver-dim">{t.settings.adminOnly}</p>}
    </div>
  );
}
