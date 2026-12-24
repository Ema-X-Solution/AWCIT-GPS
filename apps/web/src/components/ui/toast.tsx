'use client';
import { Toaster, toast } from 'sonner';
import { LOCALES, useLang } from '@/lib/i18n';

/**
 * One place for every on-screen message in the app.
 *
 * The dashboard used to hand-roll its own toasts: a `useState<string | null>` per screen, a timer, a
 * fixed card in a corner, and a different shape in each. This wraps a maintained library (sonner)
 * once, so a screen calls `notify.success(...)` and nothing else: no timers, no local state, no
 * second visual language. The mount is `AppToaster`, drawn once in the app frame.
 *
 * Screens still on their own toasts are listed in the PR that introduced this so they can move over
 * one at a time; nothing is ripped out at once.
 */
export const notify = {
  success: (message: string) => toast.success(message),
  error: (message: string) => toast.error(message),
  info: (message: string) => toast.info(message),
  /** A message that needs no colour, for "saved" style confirmations that already carry a title. */
  message: (message: string) => toast(message),
};

/**
 * The single mount. It follows the app's reading direction: Arabic lands on the far right, English on
 * the far left, and switching language moves it while the app is open - the position is read from the
 * same locale the page reads its `dir` from, so it re-renders with the language, not only on load.
 */
export function AppToaster() {
  const { lang } = useLang();
  const dir = LOCALES[lang].dir;
  return (
    <Toaster
      position={dir === 'rtl' ? 'top-right' : 'top-left'}
      dir={dir}
      closeButton
      richColors
      // Above the map's own controls (which sit at 1000) and below the app's dialogs (20000).
      toastOptions={{ className: 'font-[inherit]', style: { zIndex: 21000 } }}
    />
  );
}
