'use client';

import { LANG_ORDER, LOCALES, useLang, useT } from '@/lib/i18n';

interface Props { className?: string; variant?: 'field' | 'pill'; compact?: boolean }

/**
 * Language picker; each language is named in its own script so anyone can find theirs.
 * `pill` is the compact form used over the map: the code shows, the native menu does the work.
 */
export function LanguageSwitcher({ className = '', variant = 'field', compact = false }: Props) {
  const { lang, setLang } = useLang();
  const t = useT();

  if (variant === 'pill') {
    return (
      <span className={`relative inline-flex ${className}`}>
        <span
          aria-hidden
          className={`grid place-items-center rounded-xl bg-shell font-bold text-ink shadow-lg ring-1 ring-line ${compact ? 'h-8 min-w-8 px-1.5 text-[10.5px]' : 'h-10 min-w-10 px-2.5 text-xs'}`}
        >
          {LOCALES[lang].short}
        </span>
        <select
          aria-label={t.common.language}
          title={t.common.language}
          value={lang}
          onChange={(e) => setLang(e.target.value as typeof lang)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {LANG_ORDER.map((l) => <option key={l} value={l}>{LOCALES[l].name}</option>)}
        </select>
      </span>
    );
  }

  return (
    <select
      aria-label={t.common.language}
      title={t.common.language}
      value={lang}
      onChange={(e) => setLang(e.target.value as typeof lang)}
      className={`rounded-lg border border-line bg-shell px-2 py-1.5 text-xs text-ink outline-none focus:border-brand ${className}`}
    >
      {LANG_ORDER.map((l) => <option key={l} value={l}>{LOCALES[l].name}</option>)}
    </select>
  );
}
