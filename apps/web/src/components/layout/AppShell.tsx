'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { isSignedIn } from '@/lib/auth';
import { useRealtime } from '@/lib/realtime';
import { Alert } from '@/lib/types';
import { AlertToaster } from './AlertToaster';
import { NAV_COLLAPSED_KEY, Sidebar } from './Sidebar';

const TOAST_MS = 8000;

/** Page frame for logged-in screens: side navigation, unread counter and on-screen alert toasts. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState<Alert[]>([]);
  // The rail floats over the screen, so the page frame carries its width as an inset instead.
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!isSignedIn()) { router.replace('/login'); return; }
    setReady(true);
    api<Alert[]>('/alerts?unread=true').then((a) => setUnread(a.length)).catch(() => undefined);
  }, [router]);

  useEffect(() => { setCollapsed(localStorage.getItem(NAV_COLLAPSED_KEY) === '1'); }, []);
  const toggleRail = useCallback(
    () => setCollapsed((c) => { localStorage.setItem(NAV_COLLAPSED_KEY, c ? '0' : '1'); return !c; }),
    [],
  );

  const dismiss = useCallback((id: string) => setToasts((p) => p.filter((a) => a.id !== id)), []);

  useRealtime((m) => {
    if (m.type !== 'alert') return;
    setUnread((n) => n + 1);
    setToasts((p) => [m.alert, ...p].slice(0, 4));
    setTimeout(() => dismiss(m.alert.id), TOAST_MS);
  });

  if (!ready) return null;
  return (
    <div className="h-dvh" style={{ ['--rail' as string]: collapsed ? '65px' : '273px' }}>
      <Sidebar unread={unread} collapsed={collapsed} onToggle={toggleRail} />
      <AlertToaster toasts={toasts} dismiss={dismiss} />
      <main className="h-full min-h-0 min-w-0 pb-14 transition-[padding] duration-200 md:pb-0 md:ps-[var(--rail)]">{children}</main>
    </div>
  );
}
