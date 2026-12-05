'use client';
import { useT } from '@/lib/i18n';
import { Alert } from '@/lib/types';

export function AlertToaster({ toasts, dismiss }: { toasts: Alert[]; dismiss: (id: string) => void }) {
  const t = useT();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[2000] mx-auto flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((a) => (
        <div key={a.id} className="pointer-events-auto rounded-xl border border-gold/60 bg-navy-800 p-3 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-gold">{t.alerts.type[a.type]}</div>
              <div className="text-sm">{a.vehicle.name}{a.vehicle.plate ? ` · ${a.vehicle.plate}` : ''}</div>
            </div>
            <button onClick={() => dismiss(a.id)} className="text-silver-dim hover:text-silver" aria-label="close">×</button>
          </div>
        </div>
      ))}
    </div>
  );
}
