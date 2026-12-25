'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useT } from '@/lib/i18n';
import { MenuIcon } from '../ui/icons';
import { RailBody } from './Sidebar';

/**
 * The phone's navigation: one floating button that slides the rail in as a drawer.
 *
 * The drawer draws the desktop rail itself - `RailBody` - rather than a copy of it. It used to carry its
 * own rows, and they had drifted: one colour for every glyph, no accent bar on the current screen, a
 * different active weight. A second rendering of the same list is how that happens, so there is one.
 */
interface Props {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  isAdmin: boolean;
  initial: string;
  email?: string;
  role?: string;
  onLogout: () => void;
  onPassword: () => void;
}

/** The one menu button: floating at the bottom-start corner, and only where the rail is hidden. */
function Fab({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button onClick={onOpen} aria-label={t.nav.expand} aria-expanded={open} aria-haspopup="dialog" data-mobile-nav-fab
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

export function MobileNav({ open, onOpen, onClose, isAdmin, initial, email, role, onLogout, onPassword }: Props) {
  const t = useT();
  const path = usePathname();
  useCloseOnEscape(open, onClose);
  return (
    <>
      <Fab open={open} onOpen={onOpen} />
      {open && (
        <div className="fixed inset-0 z-[1500] md:hidden" role="dialog" aria-modal="true" aria-label={t.nav.expand}>
          <button className="absolute inset-0 bg-black/45" aria-label={t.nav.collapse} onClick={onClose} />
          <aside className="absolute inset-y-0 start-0 flex w-[82vw] max-w-[300px] flex-col border-e border-line bg-rail shadow-2xl">
            <RailBody collapsed={false} isAdmin={isAdmin} path={path} onNavigate={onClose}
              onLogout={onLogout} onPassword={onPassword} email={email} role={role} initial={initial} />
          </aside>
        </div>
      )}
    </>
  );
}
