'use client';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { MoonIcon, SunIcon } from './icons';

/** The light/dark switch: a sun in dark mode (press for light) and a moon in light mode. */
export function ThemeToggle({ className = '', size = 'size-5' }: { className?: string; size?: string }) {
  const t = useT();
  const { theme, toggle } = useTheme();
  const next = theme === 'dark' ? t.theme.light : t.theme.dark;
  return (
    <button type="button" onClick={toggle} title={next} aria-label={next} aria-pressed={theme === 'dark'} data-theme-toggle
      className={className}>
      {theme === 'dark' ? <SunIcon className={size} /> : <MoonIcon className={size} />}
    </button>
  );
}
