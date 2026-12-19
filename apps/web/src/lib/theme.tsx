'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'awcit.theme';

interface Ctx { theme: Theme; setTheme: () => void; toggle: () => void }
const ThemeCtx = createContext<Ctx>({ theme: 'light', setTheme: () => undefined, toggle: () => undefined });

const apply = (t: Theme) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; };

/**
 * Light only. The platform is a light product: the top bar's moon is gone, the stored choice is
 * dropped rather than read, and the two setters keep the page light so nothing can flip it. The dark
 * tokens and rules stay in the stylesheet, unreachable, so bringing dark back is one change here.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme] = useState<Theme>('light');

  useEffect(() => {
    try { localStorage.removeItem(KEY); } catch { /* a blocked store cannot bring dark back either */ }
    apply('light');
  }, []);

  const setTheme = useCallback(() => { apply('light'); }, []);
  const toggle = useCallback(() => { apply('light'); }, []);
  const value = useMemo(() => ({ theme, setTheme, toggle }), [theme, setTheme, toggle]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
