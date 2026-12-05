'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ar, Strings, LangCode } from './locales/ar';
import { en } from './locales/en';
import { zh } from './locales/zh';
import { hi } from './locales/hi';

export type { Strings, LangCode };

/** One file per language under ./locales; every file has the same keys as ar.ts (checked by tsc). */
export const LOCALES: Record<LangCode, Strings> = { ar, en, zh, hi };
export const LANG_ORDER: LangCode[] = ['ar', 'en', 'zh', 'hi'];
export const DEFAULT_LANG: LangCode = 'ar';
const STORAGE_KEY = 'awcit.lang';

interface I18n { lang: LangCode; setLang: (l: LangCode) => void; t: Strings }
const Ctx = createContext<I18n>({ lang: DEFAULT_LANG, setLang: () => {}, t: ar });

/** Arabic until the saved choice is read, so the server and first client render match. */
export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<LangCode>(DEFAULT_LANG);
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in LOCALES) setLangState(saved as LangCode);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = LOCALES[lang].dir;
    document.title = LOCALES[lang].meta.title;
  }, [lang]);
  const setLang = useCallback((l: LangCode) => { localStorage.setItem(STORAGE_KEY, l); setLangState(l); }, []);
  const value = useMemo(() => ({ lang, setLang, t: LOCALES[lang] }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The strings of the current language. */
export const useT = (): Strings => useContext(Ctx).t;
export const useLang = () => { const { lang, setLang } = useContext(Ctx); return { lang, setLang }; };
