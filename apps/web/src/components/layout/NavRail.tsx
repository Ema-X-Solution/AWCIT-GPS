'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { clearToken } from '@/lib/auth';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { useT, Strings } from '@/lib/i18n';
import { Logo } from '../ui/Logo';
import { BellIcon, ChevronIcon, FenceIcon, GearIcon, LogoutIcon, MapIcon, ReportIcon, TripsIcon } from '../ui/icons';

const linkList = (t: Strings) => [
  { href: '/', label: t.nav.map, Icon: MapIcon },
  { href: '/trips', label: t.nav.trips, Icon: TripsIcon },
  { href: '/reports', label: t.nav.reports, Icon: ReportIcon },
  { href: '/geofences', label: t.nav.geofences, Icon: FenceIcon },
  { href: '/alerts', label: t.nav.alerts, Icon: BellIcon },
  { href: '/settings', label: t.nav.settings, Icon: GearIcon },
];

const STORAGE_KEY = 'awcit.nav.collapsed';
const isActive = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href));

function Badge({ n }: { n: number }) {
  if (n <= 0) return null;
  return <span className="absolute -top-1 -end-1 grid min-w-5 place-items-center rounded-full bg-gold px-1 text-[11px] font-bold text-navy-950">{n}</span>;
}

/** Navigation: a collapsible side rail on desktop, a bottom tab bar on phones. */
export function NavRail({ unread }: { unread: number }) {
  const t = useT();
  const LINKS = linkList(t);
  const path = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => { setCollapsed(localStorage.getItem(STORAGE_KEY) === '1'); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem(STORAGE_KEY, c ? '0' : '1'); return !c; });
  const logout = () => { clearToken(); router.replace('/login'); };

  return (
    <>
      <nav className={`hidden shrink-0 flex-col border-e border-navy-700 bg-navy-900 transition-[width] md:flex ${collapsed ? 'w-16' : 'w-52'}`}>
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          {!collapsed && <Logo className="h-8" />}
          <button onClick={toggle} title={collapsed ? t.nav.expand : t.nav.collapse} aria-label={collapsed ? t.nav.expand : t.nav.collapse}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-silver-dim hover:bg-navy-800 hover:text-silver">
            <ChevronIcon className={collapsed ? '' : 'rotate-180'} />
          </button>
        </div>
        <ul className="flex-1 space-y-1 px-2 py-2">
          {LINKS.map(({ href, label, Icon }) => (
            <li key={href}>
              <Link href={href} title={label}
                className={`relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${isActive(path, href) ? 'bg-electric text-white' : 'hover:bg-navy-800'} ${collapsed ? 'justify-center' : ''}`}>
                <span className="relative"><Icon />{href === '/alerts' && collapsed && <Badge n={unread} />}</span>
                {!collapsed && <span className="flex-1">{label}</span>}
                {!collapsed && href === '/alerts' && unread > 0 && <span className="rounded-full bg-gold px-2 text-xs font-bold text-navy-950">{unread}</span>}
              </Link>
            </li>
          ))}
        </ul>
        <div className="border-t border-navy-800 p-2">
          {!collapsed && <div className="px-1 pb-2"><LanguageSwitcher className="w-full" /></div>}
          <button onClick={logout} title={t.nav.logout} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-silver-dim hover:bg-navy-800 hover:text-silver ${collapsed ? 'justify-center' : ''}`}>
            <LogoutIcon />{!collapsed && t.nav.logout}
          </button>
        </div>
      </nav>

      <nav className="flex h-14 shrink-0 items-stretch border-t border-navy-700 bg-navy-900 md:hidden">
        {LINKS.map(({ href, label, Icon }) => (
          <Link key={href} href={href} aria-label={label}
            className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${isActive(path, href) ? 'text-electric' : 'text-silver-dim'}`}>
            <span className="relative"><Icon />{href === '/alerts' && <Badge n={unread} />}</span>
            {label}
          </Link>
        ))}
        <button onClick={logout} aria-label={t.nav.logout} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-silver-dim">
          <LogoutIcon />{t.nav.logout}
        </button>
      </nav>
    </>
  );
}
