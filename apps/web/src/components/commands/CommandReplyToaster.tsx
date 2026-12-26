'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { zoneClock } from '@/lib/time-zone';
import { ReplyDetailsDialog } from './ReplyDetailsDialog';

/** What a device answered, as the socket delivered it. */
export interface CommandReplyToast {
  id: string;
  /** The device or the vehicle it is fitted to, whichever the platform knows. */
  device: string;
  /** ISO instant the device's answer reached the ingest. */
  at: string;
  text: string;
}

/**
 * The answer a device just gave, on top of whatever screen the operator is on.
 *
 * A reply arrives seconds after the command, usually while the operator has moved on to something else,
 * so it is pushed rather than waiting for the log to be opened. Two lines, because a reply can be a
 * paragraph and a toast that grows to fill the screen hides the work behind it; the whole text is in the
 * log's «رد الجهاز» column.
 */
export function CommandReplyToaster({ toasts, dismiss }: { toasts: CommandReplyToast[]; dismiss: (id: string) => void }) {
  const t = useT();
  // The card shows two lines; clicking it opens the whole answer in the same dialog the log uses.
  const [open, setOpen] = useState<CommandReplyToast | null>(null);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[30001] mx-auto flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((r) => {
        const lines = r.text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 2).join('\n');
        return (
          <div key={r.id} className="pointer-events-auto relative overflow-hidden rounded-xl bg-shell p-3 ps-4 shadow-2xl ring-1 ring-line" data-testid="command-reply-toast">
            <span className="pointer-events-none absolute inset-y-0 start-0 w-1 bg-[#1B6FD8]" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-ink">{t.commands.replyToast}</div>
                {/* Who answered and when: two replies from two devices look alike without it. */}
                <div className="text-[12px] text-ink-dim">{r.device} · {zoneClock(new Date(r.at))}</div>
                <button type="button" onClick={() => setOpen(r)} data-testid="command-reply-open"
                  className="mt-1 block w-full whitespace-pre-wrap break-words text-start text-[12px] text-ink hover:underline" dir="auto">
                  {lines}
                </button>
              </div>
              <button onClick={() => dismiss(r.id)} className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink" aria-label={t.commands.cancel}>×</button>
            </div>
          </div>
        );
      })}

      <ReplyDetailsDialog open={open !== null} reply={open ? { device: open.device, at: open.at, text: open.text } : null}
        onClose={() => setOpen(null)} />
    </div>
  );
}
