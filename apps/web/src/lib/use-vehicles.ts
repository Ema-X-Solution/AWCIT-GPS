'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { useRealtime } from './realtime';
import { Vehicle } from './types';

/** Vehicle list that loads once and then follows live updates. Also re-ticks so "offline" stays current. */
export function useVehicles() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setVehicles(await api<Vehicle[]>('/vehicles'));
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  useRealtime((m) => {
    if (m.type !== 'vehicle') return;
    setVehicles((prev) => {
      const i = prev.findIndex((v) => v.id === m.vehicle.id);
      if (i === -1) return [...prev, m.vehicle];
      const next = [...prev];
      next[i] = m.vehicle;
      return next;
    });
  });

  return { vehicles, loading, reload: load };
}
