'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { useRealtime } from '@/lib/realtime';
import { Alert } from '@/lib/types';
import { AlertToaster } from './AlertToaster';
import { Header } from './Header';

const TOAST_MS = 8000;

/** Page frame for logged-in screens: header, unread counter and on-screen alert toasts. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState<Alert[]>([]);

  useEffect(() => {
    if (!getToken()) { router.replace('/login'); return; }
    setReady(true);
    api<Alert[]>('/alerts?unread=true').then((a) => setUnread(a.length)).catch(() => undefined);
  }, [router]);

  const dismiss = useCallback((id: string) => setToasts((p) => p.filter((a) => a.id !== id)), []);

  useRealtime((m) => {
    if (m.type !== 'alert') return;
    setUnread((n) => n + 1);
    setToasts((p) => [m.alert, ...p].slice(0, 4));
    setTimeout(() => dismiss(m.alert.id), TOAST_MS);
  });

  if (!ready) return null;
  return (
    <div className="flex h-dvh flex-col">
      <Header unread={unread} />
      <AlertToaster toasts={toasts} dismiss={dismiss} />
      <main className="min-h-0 flex-1">{children}</main>
    </div>
  );
}
