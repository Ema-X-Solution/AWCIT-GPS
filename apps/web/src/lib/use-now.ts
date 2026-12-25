'use client';
import { useEffect, useState } from 'react';

/**
 * The current time, re-read every `intervalMs`.
 *
 * It is a clock, not a request: it exists so a screen can re-derive what changes with time (a vehicle
 * turning offline) without asking the server again. The tab being hidden stops the tick; the first
 * tick after it comes back catches the clock up in one step.
 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      tick();
    }, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
  return now;
}
