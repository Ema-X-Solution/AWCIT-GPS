'use client';
import { useT } from '@/lib/i18n';

export function LoadError() {
  const t = useT();
  return (
    <div role="alert" className="relative z-[1100] bg-shell text-danger">
      <button type="button" className="px-3 py-1" onClick={() => window.location.reload()}>
        {t.common.error} ↻
      </button>
    </div>
  );
}
