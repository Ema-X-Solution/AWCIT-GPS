'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { clearToken } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/use-me';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { ThemeToggle } from '../ui/ThemeToggle';
import { Logo } from '../ui/Logo';
import { ChevronIcon, LogoutIcon } from '../ui/icons';
import { NavItem, NAV_FOOTER, NAV_ITEMS, NAV_MOBILE, isActive } from './nav';

const STORAGE_KEY = 'awcit.nav.collapsed';

/** One sidebar row: a link for a screen that exists, a marked-up label for one that does not yet. */
function Row({ item, path, collapsed }: { item: NavItem; path: string; collapsed: boolean }) {
  const t = useT();
  const label = t.nav[item.key];
  const active = item.href ? isActive(path, item.href) : false;
  const shared = `relative flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${collapsed ? 'justify-center' : ''}`;
  const body = (
    <>
      <item.Icon className="size-[21px] shrink-0" />
      {!collapsed && <span className="min-w-0 flex-1 truncate text-[13.5px]">{label}</span>}
      {!collapsed && !item.href && (
        <span className="shrink-0 rounded-full bg-shell-3 px-1.5 py-0.5 text-[10px] font-semibold text-ink-dim">{t.nav.soon}</span>
      )}
    </>
  );
  if (!item.href) {
    return (
      <span aria-disabled="true" title={t.nav.soonHint} className={`${shared} cursor-not-allowed text-ink-dim/60`}>{body}</span>
    );
  }
  return (
    <Link href={item.href} title={label} aria-current={active ? 'page' : undefined}
      className={`${shared} ${active ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-ink hover:bg-shell-2'}`}>
      {body}
    </Link>
  );
}

/** Left/right side navigation: the app's own screens plus the ones planned, marked as not available yet. */
export function Sidebar({ unread }: { unread: number }) {
  const t = useT();
  // The phone bar keeps one line per tab, so it uses the short labels.
  const short = t.navShort as Partial<Record<string, string>>;
  const path = usePathname();
  const router = useRouter();
  const me = useMe();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => { setCollapsed(localStorage.getItem(STORAGE_KEY) === '1'); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem(STORAGE_KEY, c ? '0' : '1'); return !c; });
  const logout = () => { clearToken(); router.replace('/login'); };
  const badge = unread > 0 && (
    <span className="pointer-events-none absolute end-2.5 top-1/2 grid min-w-5 -translate-y-1/2 place-items-center rounded-full bg-danger px-1 text-[10.5px] font-bold leading-4 text-white">{unread}</span>
  );
  const initial = (me?.email ?? 'A').trim().charAt(0).toUpperCase();

  return (
    <>
      <aside className={`hidden shrink-0 flex-col border-e border-line bg-shell transition-[width] md:flex ${collapsed ? 'w-[4.75rem]' : 'w-[17rem]'}`}>
        <div className={`flex items-center gap-2 px-3 ${collapsed ? 'justify-center py-3' : 'py-4'}`}>
          {collapsed ? <Logo variant="mark" className="h-8 shrink-0" /> : <Logo className="h-10 max-w-[11rem]" />}
          <button onClick={toggle} title={collapsed ? t.nav.expand : t.nav.collapse} aria-label={collapsed ? t.nav.expand : t.nav.collapse}
            className={`grid size-6 shrink-0 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink ${collapsed ? '' : 'ms-auto'}`}>
            <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <ul className="space-y-0.5">
            {NAV_ITEMS.map((item) => (
              <li key={item.key} className="relative">
                <Row item={item} path={path} collapsed={collapsed} />
                {item.key === 'alerts' && !collapsed && badge}
              </li>
            ))}
          </ul>
          <div className="my-2 border-t border-line" />
          <ul className="space-y-0.5">
            {NAV_FOOTER.map((item) => <li key={item.key}><Row item={item} path={path} collapsed={collapsed} /></li>)}
          </ul>
        </nav>

        <div className="border-t border-line p-2">
          <div className={`flex items-center gap-2 ${collapsed ? 'flex-col' : ''}`}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ok text-sm font-bold text-white">{initial}</span>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] font-semibold text-ink" title={me?.email}>{me?.email ?? t.account.title}</div>
                <div className="truncate text-[10.5px] text-ink-dim">{me ? t.account[me.role] : ''}</div>
              </div>
            )}
            <ThemeToggle className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink" size="size-[18px]" />
            <LanguageSwitcher variant="pill" compact />
            <button onClick={logout} title={t.nav.logout} aria-label={t.nav.logout}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <LogoutIcon className="size-[18px]" />
            </button>
          </div>
        </div>
      </aside>

      <nav className="flex h-14 shrink-0 items-stretch border-t border-line bg-shell md:hidden">
        {NAV_MOBILE.map((item) => (
          <Link key={item.key} href={item.href ?? '/'} aria-label={t.nav[item.key]}
            className={`relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-[9.5px] leading-4 ${item.href && isActive(path, item.href) ? 'font-semibold text-brand-ink' : 'text-ink-dim'}`}>
            <span className="relative"><item.Icon className="size-[20px]" />{item.key === 'alerts' && unread > 0 && (
              <span className="absolute -end-2 -top-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[9px] font-bold text-white">{unread}</span>
            )}</span>
            <span className="w-full truncate whitespace-nowrap text-center">{short[item.key] ?? t.nav[item.key]}</span>
          </Link>
        ))}
        <button onClick={logout} aria-label={t.nav.logout} className="flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-[9.5px] leading-4 text-ink-dim">
          <LogoutIcon className="size-[20px]" />
          <span className="w-full truncate whitespace-nowrap text-center">{t.navShort.logout}</span>
        </button>
      </nav>
    </>
  );
}
