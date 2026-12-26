'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { clearToken } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/use-me';
import { Logo } from '../ui/Logo';
import { ChevronIcon, KeyIcon, LogoutIcon, MenuIcon } from '../ui/icons';
import { tokenRole } from '@/lib/auth';
import { NavItem, NAV_FOOTER, NAV_ITEMS, isActive } from './nav';
import { MobileNav } from './MobileNav';
import { PasswordDialog } from '../account/PasswordDialog';
import { NotificationsButton } from '../account/NotificationsButton';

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
function Row({ item, path, collapsed, accent, onNavigate }: { item: NavItem; path: string; collapsed: boolean; accent: (typeof ACCENTS)[number]; onNavigate?: () => void }) {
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
  // A row for the screen already open goes nowhere: the router sees the same url and does nothing.
  // So the screen is told to go back to its own default view instead - the alerts list returns to
  // the map and its panel, the way a fresh visit lands - and the other sections are unaffected.
  const onClick = () => {
    onNavigate?.();
    if (active) window.dispatchEvent(new CustomEvent('awcit:nav-reset', { detail: { href: item.href } }));
  };
  return (
    <Link href={item.href} title={label} onClick={onClick} aria-current={active ? 'page' : undefined}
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
export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const t = useT();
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
  const initial = (me?.email ?? 'A').trim().charAt(0).toUpperCase();
  // The phone's menu: one floating button, one drawer, and the drawer draws this same rail.
  const [navOpen, setNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const closePassword = useCallback(() => setPasswordOpen(false), []);

  return (
    <>
      <aside data-app-nav style={{ width: 'var(--rail)' }}
        className="fixed inset-y-0 start-0 z-[1200] hidden flex-col border-e border-line bg-rail transition-[width] duration-200 md:flex">
        <RailBody collapsed={collapsed} isAdmin={isAdmin} path={path} onToggle={onToggle}
          onLogout={logout} onPassword={() => setPasswordOpen(true)} email={me?.email} role={me?.role} initial={initial} />
      </aside>

      <MobileNav open={navOpen} onOpen={() => setNavOpen(true)} onClose={() => setNavOpen(false)}
        isAdmin={isAdmin} initial={initial} email={me?.email} role={me?.role} onLogout={logout}
        onPassword={() => { setNavOpen(false); setPasswordOpen(true); }} />

      {passwordOpen && <PasswordDialog onClose={closePassword} />}

    </>
  );
}

/**
 * The rail itself: the head, the rows and the foot, with no opinion about where it is drawn.
 *
 * The desktop column and the phone's drawer both draw exactly this - same accents, same active bar, same
 * hover - because a second copy of the rows is how the two shapes drifted apart in the first place. The
 * only difference is `onNavigate`: in a drawer a tap has to close the drawer.
 */
export function RailBody({ collapsed, isAdmin, path, onToggle, onNavigate, onLogout, onPassword, email, role, initial }: {
  collapsed: boolean;
  isAdmin: boolean;
  path: string;
  /** Absent in the drawer: the drawer is always open, so there is nothing to fold. */
  onToggle?: () => void;
  onNavigate?: () => void;
  onLogout: () => void;
  onPassword: () => void;
  email?: string;
  role?: string;
  initial: string;
}) {
  const t = useT();
  const fold = collapsed ? t.nav.expand : t.nav.collapse;
  return (
    <>
      {/* Shut, the head starts where the rail's rows start, so the menu button sits on the same line as their glyphs. */}
      <div className={`rail-head flex items-center ${collapsed ? 'justify-center py-3' : 'gap-2 px-3 py-4'}`}>
        {!collapsed && <Logo className="rail-logo h-10 max-w-[11rem]" />}
        {onToggle ? (
          <button onClick={onToggle} title={fold} aria-label={fold} aria-expanded={!collapsed} data-nav-toggle
            className={collapsed
              ? 'grid size-[34px] place-items-center rounded-[8px] text-muted transition hover:bg-rail-hover'
              : 'ms-auto grid size-[23px] shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink'}>
            {collapsed
              ? <MenuIcon className="size-[18px]" />
              : <ChevronIcon className="size-[23px] rotate-180 rtl:rotate-0" />}
          </button>
        ) : onNavigate && (
          <button onClick={onNavigate} title={t.nav.collapse} aria-label={t.nav.collapse}
            className="ms-auto grid size-[23px] shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <ChevronIcon className="size-[23px] rotate-180 rtl:rotate-0" />
          </button>
        )}
      </div>

      <nav className="rail-nav min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="space-y-px">
          {NAV_ITEMS.filter((i) => !i.adminOnly || isAdmin).map((item, i) => (
            <li key={item.key} className="relative">
              <Row item={item} path={path} collapsed={collapsed} accent={accentFor(i)} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
        <div className="rail-divider my-1 border-t border-line" />
        <ul className="space-y-px">
          {NAV_FOOTER.map((item, i) => (
            <li key={item.key}>
              <Row item={item} path={path} collapsed={collapsed} accent={accentFor(NAV_ITEMS.length + i)} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </nav>

      <div className="rail-foot border-t border-line p-1">
        {/* Shut, the foot icons start on the same line as the rail's glyphs, not centred in the rail. */}
        {collapsed ? (
          <div className="rail-foot-group flex flex-col items-center gap-1">
            <span className="mx-2 grid size-8 shrink-0 place-items-center rounded-full bg-ok text-[13px] font-bold text-white" title={email}>{initial}</span>
            <NotificationsButton />
            <button onClick={onPassword} title={t.account.changePassword} aria-label={t.account.changePassword}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <KeyIcon className="size-[18px]" />
            </button>
            <button onClick={onLogout} title={t.nav.logout} aria-label={t.nav.logout}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <LogoutIcon className="size-[18px]" />
            </button>
          </div>
        ) : (
          <div className="rail-foot-group flex items-center gap-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ok text-sm font-bold text-white">{initial}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] font-semibold text-ink" dir="ltr" title={email}>{email ?? t.account.title}</div>
              <div className="truncate text-[10.5px] text-ink-dim">{role ? t.account[role as 'admin' | 'viewer'] : ''}</div>
            </div>
            <NotificationsButton />
            <button onClick={onPassword} title={t.account.changePassword} aria-label={t.account.changePassword}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <KeyIcon className="size-[18px]" />
            </button>
            <button onClick={onLogout} title={t.nav.logout} aria-label={t.nav.logout}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
              <LogoutIcon className="size-[18px]" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
