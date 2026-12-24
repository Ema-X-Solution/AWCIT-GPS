'use client';
import { useT } from '@/lib/i18n';
import { Alert } from '@/lib/types';

export function AlertToaster({ toasts, dismiss }: { toasts: Alert[]; dismiss: (id: string) => void }) {
  const t = useT();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-[30000] mx-auto flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((a) => (
        <div key={a.id} className="pointer-events-auto relative overflow-hidden rounded-xl bg-shell p-3 ps-4 shadow-2xl ring-1 ring-line">
          <span className="pointer-events-none absolute inset-y-0 start-0 w-1 bg-gold" />
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-ink">{t.alerts.type[a.type]}</div>
              <div className="text-sm text-ink-dim">{a.vehicle.name}{a.vehicle.plate ? ` · ${a.vehicle.plate}` : ''}</div>
            </div>
            <button onClick={() => dismiss(a.id)} className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink" aria-label="close">×</button>
          </div>
        </div>
      ))}
    </div>
  );
}
