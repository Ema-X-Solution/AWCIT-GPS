'use client';
import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { isSignedIn } from '@/lib/auth';
import { useRealtime } from '@/lib/realtime';
import { Alert } from '@/lib/types';
import { AlertToaster } from './AlertToaster';
import { AppToaster } from '@/components/ui/toast';
import { armAlertSound, playAlertSound } from '@/lib/alert-sound';
import { CommandReplyToast, CommandReplyToaster } from '@/components/commands/CommandReplyToaster';
import { NAV_COLLAPSED_KEY, Sidebar } from './Sidebar';
import { MapSurface } from '@/components/map/MapSurface';

const TOAST_MS = 8000;
/** An alert card lives four seconds. With three hundred vehicles a rule can fire dozens at once, so
 * the rest wait in a queue behind a "+N" chip instead of covering the screen. */
const ALERT_TOAST_MS = 4000;
/** How many alert cards are on screen at the same time. */
const ALERT_TOASTS_SHOWN = 3;

/**
 * Screens that draw a map under the rail. They keep the shut rail's 65px inset so the map holds its
 * width and its centre when the panel opens; the panel draws over the map. Every other screen
 * reserves the rail's full width instead, so its own header and controls are never hidden behind
 * the panel - the rail is only meant to float over the map.
 */
const FULL_BLEED = new Set(['/', '/activation', '/landmarks', '/roads']);


/**
 * Page frame for logged-in screens: side navigation and the on-screen alert toasts.
 *
 * There is no unread counter and no read state: the alerts screen this dashboard mirrors has none, so
 * an alert is an event that happened, not a message waiting for someone.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<Alert[]>([]);
  /** Alerts that arrived while three cards were already up. They wait here, newest last. */
  const [queued, setQueued] = useState<Alert[]>([]);
  // The answers devices gave, kept apart from the alerts: a reply is not an alarm, and it has its own
  // card and its own timeout.
  const [replies, setReplies] = useState<CommandReplyToast[]>([]);
  // The rail floats over the screen. The page frame only ever reserves the shut rail's 65px, so a
  // screen under it (the map) keeps its width and its centre when the panel opens or shuts; the
  // opened panel draws over the content, and the controls that sit on that edge step aside by
  // --nav-extra instead of the content reflowing.
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!isSignedIn()) { router.replace('/login'); return; }
    setReady(true);
  }, [router]);

  useEffect(() => { setCollapsed(localStorage.getItem(NAV_COLLAPSED_KEY) === '1'); }, []);
  // Browsers refuse to start audio before the page has been touched, so the chime is armed on the
  // first click or keypress and plays from the next alert on.
  useEffect(() => { armAlertSound(); }, []);
  const toggleRail = useCallback(
    () => setCollapsed((c) => { localStorage.setItem(NAV_COLLAPSED_KEY, c ? '0' : '1'); return !c; }),
    [],
  );

  // A card leaving makes room for the next one in the queue, so the queue drains on its own.
  const dismiss = useCallback((id: string) => {
    setToasts((p) => p.filter((a) => a.id !== id));
    setQueued((q) => {
      if (q.length === 0) return q;
      const [next, ...rest] = q;
      setToasts((p) => (p.some((a) => a.id === next.id) ? p : [next, ...p].slice(0, ALERT_TOASTS_SHOWN)));
      setTimeout(() => dismiss(next.id), ALERT_TOAST_MS);
      return rest;
    });
  }, []);

  /** The "+N" chip: put the waiting alerts on screen now, three at a time. */
  const showQueued = useCallback(() => {
    setQueued((q) => {
      const shown = q.slice(0, ALERT_TOASTS_SHOWN);
      setToasts((p) => [...shown, ...p].slice(0, ALERT_TOASTS_SHOWN));
      shown.forEach((a) => setTimeout(() => dismiss(a.id), ALERT_TOAST_MS));
      return q.slice(ALERT_TOASTS_SHOWN);
    });
  }, [dismiss]);

  const dismissReply = useCallback((id: string) => setReplies((p) => p.filter((r) => r.id !== id)), []);

  useRealtime((m) => {
    if (m.type === 'command.reply') {
      // Keyed by the command it answers, so a repeated push for the same answer replaces its card
      // instead of stacking a second one.
      const id = m.commandId;
      setReplies((p) => [{ id, device: m.device.name, at: m.reply.at, text: m.reply.text }, ...p.filter((r) => r.id !== id)].slice(0, 3));
      setTimeout(() => dismissReply(id), TOAST_MS);
      return;
    }
    if (m.type !== 'alert') return;
    // The rule's own choice of tone travels with the event once the engine writes rules into alerts
    // (phase 2); until then every incoming alert uses the platform's default chime.
    playAlertSound('hint');
    // Three cards at most; the rest queue behind the "+N" chip.
    setToasts((p) => {
      if (p.length >= ALERT_TOASTS_SHOWN) {
        setQueued((q) => (q.some((a) => a.id === m.alert.id) ? q : [...q, m.alert]));
        return p;
      }
      setTimeout(() => dismiss(m.alert.id), ALERT_TOAST_MS);
      return [m.alert, ...p].slice(0, ALERT_TOASTS_SHOWN);
    });
  });

  if (!ready) return null;
  return (
    <div
      className="h-dvh"
      style={{ ['--rail' as string]: collapsed ? '65px' : '273px', ['--nav-extra' as string]: collapsed ? '0px' : '208px' }}
    >
      <Sidebar collapsed={collapsed} onToggle={toggleRail} />
      <AlertToaster toasts={toasts} dismiss={dismiss} queued={queued.length} onShowQueued={showQueued} />
      <AppToaster />
      <CommandReplyToaster toasts={replies} dismiss={dismissReply} />
      <MapSurface>
        <main
          className={`relative ${
            FULL_BLEED.has(pathname ?? '')
              ? 'h-full min-h-0 min-w-0 md:ps-[65px]'
              : 'h-full min-h-0 min-w-0 transition-[padding] duration-200 md:ps-[var(--rail)]'
          }`}
        >
          {children}
        </main>
      </MapSurface>
    </div>
  );
}
