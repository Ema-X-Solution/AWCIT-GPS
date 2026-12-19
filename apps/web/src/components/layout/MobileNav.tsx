'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useT } from '@/lib/i18n';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { ThemeToggle } from '../ui/ThemeToggle';
import { Logo } from '../ui/Logo';
import { CloseIcon, LogoutIcon, MenuIcon } from '../ui/icons';
import { NavItem, NAV_FOOTER, NAV_ITEMS, isActive } from './nav';

/**
 * The phone's navigation: one floating menu button that slides the desktop rail in as a drawer.
 * It lists exactly the rail's items (admin-only ones hidden for a viewer) and the summary row.
 * The phone has no bottom bar any more - this button is the only way in.
 */
interface Props {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  unread: number;
  isAdmin: boolean;
  initial: string;
  email?: string;
  onLogout: () => void;
}

/** The one menu button both shapes share, floating just above the phone's tab bar. */
function Fab({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button onClick={onOpen} aria-label={t.nav.expand} aria-expanded={open} aria-haspopup="dialog"
      className="fixed bottom-4 start-4 z-[1215] grid size-11 place-items-center rounded-full border border-line bg-shell text-ink shadow-lg transition active:scale-95 md:hidden">
      <MenuIcon className="size-[20px]" />
    </button>
  );
}

function useCloseOnEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}

function Badge({ unread }: { unread: number }) {
  if (unread <= 0) return null;
  return <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[10.5px] font-bold leading-4 text-white">{unread}</span>;
}

/** One row in the drawer: the same content the desktop rail shows open. */
function DrawerRow({ item, path, onClose, unread }: { item: NavItem; path: string; onClose: () => void; unread: number }) {
  const t = useT();
  const active = item.href ? isActive(path, item.href) : false;
  const body = (
    <>
      <item.Icon className="size-[19px] shrink-0 text-rail-ink" />
      <span className="min-w-0 flex-1 truncate text-[13.5px]">{t.nav[item.key]}</span>
      {item.key === 'alerts' && <Badge unread={unread} />}
      {!item.href && <span className="shrink-0 rounded-full bg-shell-3 px-1.5 py-0.5 text-[10px] font-semibold text-rail-ink/55">{t.nav.soon}</span>}
    </>
  );
  const cls = `flex items-center gap-3 rounded-xl px-3 py-[11px] ${active ? 'bg-rail-active font-semibold text-rail-ink-strong' : 'text-rail-ink'}`;
  if (!item.href) return <span aria-disabled="true" title={t.nav.soonHint} className={`${cls} cursor-not-allowed opacity-45`}>{body}</span>;
  return <Link href={item.href} onClick={onClose} aria-current={active ? 'page' : undefined} className={cls}>{body}</Link>;
}

/** Option A: the desktop rail, slid in from the start edge over the screen. */
function Drawer({ open, onClose, unread, isAdmin, initial, email, onLogout }: Omit<Props, 'variant' | 'onOpen'>) {
  const t = useT();
  const path = usePathname();
  useCloseOnEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[1500] md:hidden" role="dialog" aria-modal="true" aria-label={t.nav.expand}>
      <button className="absolute inset-0 bg-black/45" aria-label={t.nav.collapse} onClick={onClose} />
      <aside className="absolute inset-y-0 start-0 flex w-[82vw] max-w-[300px] flex-col border-e border-line bg-rail shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-3 py-3">
          <Logo className="h-9 max-w-[10rem]" />
          <button onClick={onClose} aria-label={t.nav.collapse} className="ms-auto grid size-9 place-items-center rounded-lg text-rail-ink hover:bg-rail-hover">
            <CloseIcon className="size-[18px]" />
          </button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <ul className="space-y-px">
            {NAV_ITEMS.filter((i) => !i.adminOnly || isAdmin).map((item) => (
              <li key={item.key}><DrawerRow item={item} path={path} onClose={onClose} unread={unread} /></li>
            ))}
          </ul>
          <div className="my-1 border-t border-line" />
          <ul className="space-y-px">
            {NAV_FOOTER.map((item) => <li key={item.key}><DrawerRow item={item} path={path} onClose={onClose} unread={unread} /></li>)}
          </ul>
        </nav>
        <div className="flex items-center gap-2 border-t border-line px-2 py-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ok text-[13px] font-bold text-white" title={email}>{initial}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-semibold text-ink" dir="ltr" title={email}>{email}</div>
          </div>
          <ThemeToggle className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink" size="size-[18px]" />
          <LanguageSwitcher variant="pill" compact />
          <button onClick={onLogout} aria-label={t.nav.logout} className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <LogoutIcon className="size-[18px]" />
          </button>
        </div>
      </aside>
    </div>
  );
}

export function MobileNav({ open, onOpen, ...rest }: Props) {
  return (
    <>
      <Fab open={open} onOpen={onOpen} />
      <Drawer open={open} {...rest} />
    </>
  );
}
