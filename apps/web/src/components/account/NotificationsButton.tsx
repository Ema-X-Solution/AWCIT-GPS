'use client';

import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { PushState, currentPushState, disablePush, enablePush } from '@/lib/push';

/** The bell, drawn here so this file carries its own mark like the rail's other icons. */
function BellIcon({ className, off }: { className?: string; off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M18 8a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6" />
      <path d="M10.3 19a2 2 0 0 0 3.4 0" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

/**
 * Browser notifications: one switch, in the account corner.
 *
 * It renders nothing until it knows the deployment has the feature - an api without a key pair
 * answers `off-server` and this component then draws no button at all, which is how an installation
 * that never configured notifications keeps its screens exactly as they were.
 *
 * A refusal is final in the browser's own hands: once a person has blocked notifications for this
 * site, no page can ask again, so the button says so instead of offering a prompt that cannot come.
 */
export function NotificationsButton() {
  const t = useT();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    currentPushState()
      .then((now) => { if (alive) setState(now); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  if (!state || state === 'unsupported' || state === 'off-server') return null;

  const on = state === 'on';
  const label = state === 'denied' ? t.account.notificationsBlocked : on ? t.account.notificationsOn : t.account.notificationsOff;
  const toggle = async () => {
    setBusy(true);
    try {
      setState(on ? await disablePush() : await enablePush());
    } catch {
      // A subscription that could not be registered leaves the switch where it was; the next click
      // tries again rather than pretending it worked.
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy || state === 'denied'}
      title={label}
      aria-label={label}
      aria-pressed={on}
      className={`grid size-8 shrink-0 place-items-center rounded-lg transition hover:bg-shell-2 disabled:opacity-40 ${
        on ? 'text-gold' : 'text-ink-dim hover:text-ink'
      }`}
    >
      <BellIcon className="size-[18px]" off={!on} />
    </button>
  );
}
