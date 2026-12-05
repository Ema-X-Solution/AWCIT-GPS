'use client';

import { LANG_ORDER, LOCALES, useLang, useT } from '@/lib/i18n';

/** Small language picker; each language is named in its own script so anyone can find theirs. */
export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { lang, setLang } = useLang();
  const t = useT();
  return (
    <select
      aria-label={t.common.language}
      title={t.common.language}
      value={lang}
      onChange={(e) => setLang(e.target.value as typeof lang)}
      className={`rounded-lg border border-navy-700 bg-navy-950 px-2 py-1.5 text-xs text-silver outline-none focus:border-electric ${className}`}
    >
      {LANG_ORDER.map((l) => <option key={l} value={l}>{LOCALES[l].name}</option>)}
    </select>
  );
}
