'use client';
import { useEffect, useState } from 'react';
import { api } from './api';

export interface Me { id: string; email: string; role: 'admin' | 'viewer' }

/** The signed-in account, for the sidebar footer. Null until it loads. */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { api<Me>('/auth/me').then(setMe).catch(() => undefined); }, []);
  return me;
}
