'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { clearToken } from '@/lib/auth';
import { t } from '@/lib/i18n';
import { Logo } from '../ui/Logo';

const LINKS = [
  { href: '/', label: t.nav.map },
  { href: '/trips', label: t.nav.trips },
  { href: '/geofences', label: t.nav.geofences },
  { href: '/alerts', label: t.nav.alerts },
  { href: '/settings', label: t.nav.settings },
];

export function Header({ unread }: { unread: number }) {
  const path = usePathname();
  const router = useRouter();
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-navy-700 bg-navy-900 px-4">
      <Logo className="h-9" />
      <nav className="flex flex-1 items-center gap-1 overflow-x-auto">
        {LINKS.map((l) => {
          const active = l.href === '/' ? path === '/' : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href}
              className={`relative whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition ${active ? 'bg-electric text-white' : 'hover:bg-navy-800'}`}>
              {l.label}
              {l.href === '/alerts' && unread > 0 && (
                <span className="absolute -top-1 -start-1 grid min-w-5 place-items-center rounded-full bg-gold px-1 text-[11px] font-bold text-navy-950">{unread}</span>
              )}
            </Link>
          );
        })}
      </nav>
      <button onClick={() => { clearToken(); router.replace('/login'); }} className="text-sm text-silver-dim hover:text-silver">
        {t.nav.logout}
      </button>
    </header>
  );
}
