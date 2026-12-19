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
 * Two shapes for the phone's navigation, side by side on a local branch so the choice is made by
 * looking at them, not by reading about them:
 *   'a' - a menu button that slides the desktop rail in as a drawer.
 *   'b' - a menu button that lifts a bottom sheet of the same items.
 * Both list exactly the rail's items (admin-only ones hidden for a viewer) and the summary row.
 */
export type MobileNavVariant = 'a' | 'b';

interface Props {
  variant: MobileNavVariant;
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
      className="fixed bottom-[4.25rem] start-3 z-[1215] grid size-11 place-items-center rounded-full border border-line bg-shell text-ink shadow-lg transition active:scale-95 md:hidden">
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

/** Option B: the same items as a sheet that lifts from the bottom edge. */
function Sheet({ open, onClose, unread, isAdmin, onLogout }: Omit<Props, 'variant' | 'onOpen' | 'initial' | 'email'>) {
  const t = useT();
  const path = usePathname();
  useCloseOnEscape(open, onClose);
  if (!open) return null;
  const items = [...NAV_ITEMS.filter((i) => !i.adminOnly || isAdmin), ...NAV_FOOTER];
  return (
    <div className="fixed inset-0 z-[1500] md:hidden" role="dialog" aria-modal="true" aria-label={t.nav.expand}>
      <button className="absolute inset-0 bg-black/45" aria-label={t.nav.collapse} onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 max-h-[82vh] overflow-y-auto rounded-t-2xl border-t border-line bg-shell shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-shell px-3 py-2.5">
          <span className="mx-auto absolute inset-x-0 -top-0" />
          <span className="text-[13.5px] font-semibold text-ink">القائمة</span>
          <button onClick={onClose} aria-label={t.nav.collapse} className="ms-auto grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-[18px]" />
          </button>
        </div>
        <ul className="grid grid-cols-3 gap-1.5 p-2.5">
          {items.map((item) => {
            const active = item.href ? isActive(path, item.href) : false;
            const inner = (
              <>
                <span className="relative">
                  <item.Icon className={`size-[22px] ${item.href ? 'text-brand-ink' : 'text-ink-dim'}`} />
                  {item.key === 'alerts' && unread > 0 && (
                    <span className="absolute -end-2.5 -top-1.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[9px] font-bold text-white">{unread}</span>
                  )}
                </span>
                <span className="w-full truncate text-center text-[11px] leading-4">{t.nav[item.key]}</span>
                {!item.href && <span className="text-[9px] text-ink-dim">{t.nav.soon}</span>}
              </>
            );
            const cls = `flex min-h-[74px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 ${
              active ? 'border-brand/40 bg-shell-2 font-semibold text-brand-ink' : 'border-line bg-shell-2/40 text-ink'}`;
            return (
              <li key={item.key}>
                {item.href
                  ? <Link href={item.href} onClick={onClose} aria-current={active ? 'page' : undefined} className={cls}>{inner}</Link>
                  : <span aria-disabled="true" title={t.nav.soonHint} className={`${cls} cursor-not-allowed opacity-50`}>{inner}</span>}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-2 border-t border-line px-3 py-2">
          <ThemeToggle className="grid size-9 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink" size="size-[18px]" />
          <LanguageSwitcher variant="pill" compact />
          <button onClick={onLogout} className="ms-auto flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] text-ink-dim hover:bg-shell-2 hover:text-ink">
            <LogoutIcon className="size-[16px]" />
            {t.nav.logout}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileNav({ variant, open, onOpen, ...rest }: Props) {
  return (
    <>
      <Fab open={open} onOpen={onOpen} />
      {variant === 'a' ? <Drawer open={open} {...rest} /> : <Sheet open={open} {...rest} />}
    </>
  );
}
