'use client';
import { useCallback, useEffect, useState } from 'react';

const KEY = 'awcit.vehicles.collapsed';

/** Which group sections are folded away, kept in the browser so it survives a refresh. */
export function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState<string[]>([]);

  useEffect(() => {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) setCollapsed(parsed.filter((id): id is string => typeof id === 'string'));
    } catch { /* a broken value just means nothing is folded */ }
  }, []);

  const toggle = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  return { collapsed, toggle };
}
