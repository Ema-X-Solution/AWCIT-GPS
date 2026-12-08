'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { LANG_ORDER, LOCALES, useLang, useT } from '@/lib/i18n';
import type { LangCode } from '@/lib/i18n';
import { CheckIcon } from './icons';

interface Props { className?: string; variant?: 'field' | 'pill'; compact?: boolean }

/** Each language is named in English and carries its flag, so anyone can find theirs. */
const ENGLISH_NAME: Record<LangCode, string> = { ar: 'Arabic', en: 'English', zh: 'Chinese', hi: 'Hindi' };

const POPUP_WIDTH = 200;
const ROW_WIDTH = 180;

/** The flag in a 20px circle, drawn rather than typed, so it shows on every machine. */
function Flag({ l }: { l: LangCode }) {
  const clip = `lang-flag-${l}`;
  return (
    <span className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full ring-1 ring-black/10">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden>
        <defs><clipPath id={clip}><circle cx="10" cy="10" r="10" /></clipPath></defs>
        <g clipPath={`url(#${clip})`}>
          {l === 'ar' && <><rect width="20" height="20" fill="#006C35" /><rect y="12.6" width="20" height="1.8" fill="#fff" /><rect x="4" y="6.4" width="9" height="1.5" rx="0.7" fill="#fff" /></>}
          {l === 'en' && <><rect width="20" height="20" fill="#012169" /><path d="M0 0 20 20M20 0 0 20" stroke="#fff" strokeWidth="3.6" /><path d="M0 0 20 20M20 0 0 20" stroke="#C8102E" strokeWidth="1.6" /><path d="M10 0v20M0 10h20" stroke="#fff" strokeWidth="5" /><path d="M10 0v20M0 10h20" stroke="#C8102E" strokeWidth="2.6" /></>}
          {l === 'zh' && <><rect width="20" height="20" fill="#DE2910" /><path d="m6 3.6 1.2 2.5 2.7.3-2 1.8.6 2.7L6 9.6 3.5 10.9l.6-2.7-2-1.8 2.7-.3z" fill="#FFDE00" /></>}
          {l === 'hi' && <><rect width="20" height="6.7" fill="#FF9933" /><rect y="6.7" width="20" height="6.6" fill="#fff" /><rect y="13.3" width="20" height="6.7" fill="#138808" /><circle cx="10" cy="10" r="2.1" fill="none" stroke="#000080" strokeWidth="0.9" /></>}
        </g>
      </svg>
    </span>
  );
}

/**
 * Language picker. `pill` is the compact form used over the map and in the sidebar: the code shows,
 * and the platform's popup hangs off it with every language on a row of its own. The choice applies
 * at once, so the popup carries no buttons of its own.
 */
export function LanguageSwitcher({ className = '', variant = 'field', compact = false }: Props) {
  const { lang, setLang } = useLang();
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const rect = button.current?.getBoundingClientRect();
      if (!rect) return;
      const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
      const left = rtl ? rect.right - POPUP_WIDTH : rect.left;
      setPos({ top: rect.bottom + 6, left: Math.min(Math.max(8, left), Math.max(8, window.innerWidth - POPUP_WIDTH - 8)) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  if (variant === 'pill') {
    return (
      <span className={`relative inline-flex ${className}`}>
        <button
          ref={button}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t.common.language}
          title={t.common.language}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`grid place-items-center rounded-xl bg-shell font-bold text-ink shadow-lg ring-1 ring-line ${compact ? 'h-8 min-w-8 px-1.5 text-[10.5px]' : 'h-10 min-w-10 px-2.5 text-xs'}`}
        >
          {LOCALES[lang].short}
        </button>
        {open && (
          <>
            {/* The scrim carries no colour: it only takes the click that closes the popup. */}
            <span aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-[2990]" />
            <div
              role="dialog"
              aria-label={t.common.language}
              style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, width: POPUP_WIDTH }}
              className={`fixed z-[3000] rounded-[12px] bg-shell p-[10px] shadow-[rgba(48,49,61,0.14)_0_10px_30px] ring-1 ring-line ${pos ? '' : 'invisible'}`}
            >
              <div className="flex max-h-[300px] flex-col gap-[2px] overflow-y-auto">
                {LANG_ORDER.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => { setLang(l); setOpen(false); }}
                    aria-current={l === lang}
                    style={{ width: ROW_WIDTH }}
                    className="flex h-9 shrink-0 items-center gap-2 rounded-[8px] px-[10px] text-start"
                  >
                    <Flag l={l} />
                    <span className={`text-[12.5px] font-semibold ${l === lang ? 'text-[#1CB4D9]' : 'text-[#4C4E61]'}`}>{ENGLISH_NAME[l]}</span>
                    {l === lang && <CheckIcon className="size-[15px] shrink-0 text-[#1CB4D9]" />}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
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
