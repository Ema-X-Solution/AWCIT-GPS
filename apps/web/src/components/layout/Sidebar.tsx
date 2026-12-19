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
import { ChevronIcon, LogoutIcon, MenuIcon } from '../ui/icons';
import { tokenRole } from '@/lib/auth';
import { NavItem, NAV_FOOTER, NAV_ITEMS, NAV_MOBILE, isActive } from './nav';
import { MobileNav, type MobileNavVariant } from './MobileNav';

/** Where the rail's open/shut state lives, so the page frame can inset the content by it. */
export const NAV_COLLAPSED_KEY = 'awcit.nav.collapsed';

/**
 * One hue per row: the glyph and, when the row is the current screen, the 3px bar on its start edge.
 * The colours are theme tokens, so light and dark each get the shade that reads on their surface.
 */
const ACCENTS = [
  { icon: 'text-accent-sky', bar: 'border-s-accent-sky' },
  { icon: 'text-accent-violet', bar: 'border-s-accent-violet' },
  { icon: 'text-accent-emerald', bar: 'border-s-accent-emerald' },
  { icon: 'text-accent-amber', bar: 'border-s-accent-amber' },
] as const;
const accentFor = (i: number) => ACCENTS[i % ACCENTS.length];

/** One sidebar row: a link for a screen that exists, a marked-up label for one that does not yet. */
function Row({ item, path, collapsed, accent }: { item: NavItem; path: string; collapsed: boolean; accent: (typeof ACCENTS)[number] }) {
  const t = useT();
  const label = t.nav[item.key];
  const active = item.href ? isActive(path, item.href) : false;
  // Shut, the rail keeps the glyph alone in a 30x30 box centred in the rail's column; open, the row
  // is 44px with the bar's width always reserved, so nothing shifts sideways when the current screen
  // changes.
  const shared = collapsed
    ? 'relative mx-auto grid size-[30px] place-items-center rounded-[8px] transition'
    : 'rail-row relative flex items-center gap-3 rounded-xl border-s-[3px] ps-[9px] pe-3 py-[11.5px] transition';
  const body = (
    <>
      <item.Icon className={`${collapsed ? 'size-[14px]' : 'size-[21px]'} shrink-0 ${accent.icon}`} />
      {!collapsed && <span className="min-w-0 flex-1 truncate text-[13.5px]">{label}</span>}
      {!collapsed && !item.href && (
        <span className="shrink-0 rounded-full bg-shell-3 px-1.5 py-0.5 text-[10px] font-semibold text-rail-ink/55">{t.nav.soon}</span>
      )}
    </>
  );
  if (!item.href) {
    return (
      <span aria-disabled="true" title={t.nav.soonHint} className={`${shared} border-transparent cursor-not-allowed text-rail-ink/45`}>{body}</span>
    );
  }
  return (
    <Link href={item.href} title={label} aria-current={active ? 'page' : undefined}
      className={`${shared} ${active
        ? `bg-rail-active font-semibold text-rail-ink-strong ${accent.bar}`
        : 'border-transparent text-rail-ink hover:bg-rail-hover'}`}>
      {body}
    </Link>
  );
}

/**
 * Side navigation as an overlay: it floats over the screen instead of taking a column out of it,
 * so nothing behind it reflows when it opens or shuts, and the page frame insets the content by
 * its width. Shut, it is a 64px rail of glyphs with the logo gone and the fold arrow replaced by
 * a menu button; open and shut are a click apart, never a hover.
 */
export function Sidebar({ unread, collapsed, onToggle }: { unread: number; collapsed: boolean; onToggle: () => void }) {
  const t = useT();
  // The phone bar keeps one line per tab, so it uses the short labels.
  const short = t.navShort as Partial<Record<string, string>>;
  const path = usePathname();
  const router = useRouter();
  const me = useMe();
  // The role comes from the readable cookie at once and from /auth/me after; either is enough.
  const isAdmin = (me?.role ?? tokenRole()) === 'admin';
  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    clearToken();
    router.replace('/login');
  };
  const badge = unread > 0 && (
    <span className="pointer-events-none absolute end-2.5 top-1/2 grid min-w-5 -translate-y-1/2 place-items-center rounded-full bg-danger px-1 text-[10.5px] font-bold leading-4 text-white">{unread}</span>
  );
  const initial = (me?.email ?? 'A').trim().charAt(0).toUpperCase();
  // The phone's menu, and which of the two shapes it opens. `?nav=a|b` picks the shape on this
  // variant branch only, so both can be looked at without rebuilding.
  const [navOpen, setNavOpen] = useState(false);
  const [navVariant, setNavVariant] = useState<MobileNavVariant>('a');
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('nav');
    if (v === 'a' || v === 'b') setNavVariant(v);
  }, []);
  const fold = collapsed ? t.nav.expand : t.nav.collapse;

  return (
    <>
      <aside style={{ width: 'var(--rail)' }}
        className="fixed inset-y-0 start-0 z-[1200] hidden flex-col border-e border-line bg-rail transition-[width] duration-200 md:flex">
        {/* Shut, the head starts where the rail's rows start, so the menu button sits on the same line as their glyphs. */}
        <div className={`rail-head flex items-center ${collapsed ? 'justify-center py-3' : 'gap-2 px-3 py-4'}`}>
          {!collapsed && <Logo className="rail-logo h-10 max-w-[11rem]" />}
          <button onClick={onToggle} title={fold} aria-label={fold} aria-expanded={!collapsed}
            className={collapsed
              ? 'grid size-[34px] place-items-center rounded-[8px] text-muted transition hover:bg-rail-hover'
              : 'ms-auto grid size-[23px] shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink'}>
            {collapsed
              ? <MenuIcon className="size-[18px]" />
              : <ChevronIcon className="size-[23px] rotate-180 rtl:rotate-0" />}
          </button>
        </div>

        <nav className="rail-nav min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <ul className="space-y-px">
            {NAV_ITEMS.filter((i) => !i.adminOnly || isAdmin).map((item, i) => (
              <li key={item.key} className="relative">
                <Row item={item} path={path} collapsed={collapsed} accent={accentFor(i)} />
                {item.key === 'alerts' && !collapsed && badge}
                {item.key === 'alerts' && collapsed && unread > 0 && (
                  <span className="pointer-events-none absolute start-1/2 top-1.5 ms-[9px] size-2 rounded-full bg-danger" />
                )}
              </li>
            ))}
          </ul>
          <div className="rail-divider my-1 border-t border-line" />
          <ul className="space-y-px">
            {NAV_FOOTER.map((item, i) => <li key={item.key}><Row item={item} path={path} collapsed={collapsed} accent={accentFor(NAV_ITEMS.length + i)} /></li>)}
          </ul>
        </nav>

        <div className="rail-foot border-t border-line p-1">
          {/* Shut, the foot icons start on the same line as the rail's glyphs, not centred in the rail. */}
          {collapsed ? (
            <div className="rail-foot-group flex flex-col items-center gap-1">
              <span className="mx-2 grid size-8 shrink-0 place-items-center rounded-full bg-ok text-[13px] font-bold text-white" title={me?.email}>{initial}</span>
              <ThemeToggle className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink" size="size-[18px]" />
              <LanguageSwitcher variant="pill" compact />
              <button onClick={logout} title={t.nav.logout} aria-label={t.nav.logout}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
                <LogoutIcon className="size-[18px]" />
              </button>
            </div>
          ) : (
            <div className="rail-foot-group flex items-center gap-2">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ok text-sm font-bold text-white">{initial}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] font-semibold text-ink" dir="ltr" title={me?.email}>{me?.email ?? t.account.title}</div>
                <div className="truncate text-[10.5px] text-ink-dim">{me ? t.account[me.role] : ''}</div>
              </div>
              <ThemeToggle className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink" size="size-[18px]" />
              <LanguageSwitcher variant="pill" compact />
              <button onClick={logout} title={t.nav.logout} aria-label={t.nav.logout}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
                <LogoutIcon className="size-[18px]" />
              </button>
            </div>
          )}
        </div>
      </aside>

      <MobileNav variant={navVariant} open={navOpen} onOpen={() => setNavOpen(true)} onClose={() => setNavOpen(false)}
        unread={unread} isAdmin={isAdmin} initial={initial} email={me?.email} onLogout={logout} />

      <nav className="fixed inset-x-0 bottom-0 z-[1200] flex h-14 shrink-0 items-stretch border-t border-line bg-shell md:hidden">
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
