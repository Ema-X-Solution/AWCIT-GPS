'use client';

import { useT } from '@/lib/i18n';
import type { HistoryEvent } from '@/lib/history';
import { ClockIcon } from '../ui/icons';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const date = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

/**
 * One alert of the day, drawn the way the reference draws it: its own card in the list, a red header
 * with the clock, and the alert's own text over the moment it fired.
 *
 * The text is the message the api stored when the alert fired, shown as it stands. It is not the
 * rule's name and it is not rebuilt here: a rule renamed today must not rewrite what yesterday's card
 * said. The card is 304 wide in the reference, with an 8px pad, a 12px radius, a 1px #DDE3E8 border,
 * a 22px header of a 20px clock and a 12/500 red title, then the message in 12/500 and its time in
 * 12/400, both on the start edge with the record's own 30px gutter.
 */
export function HistoryEventCard({ event }: { event: HistoryEvent }) {
  const t = useT();
  const at = Date.parse(event.occurredAt);
  return (
    <div data-history-event={event.id}
      className="relative flex w-full min-w-0 flex-col gap-2 rounded-[12px] border border-field-line p-2 text-start">
      <div className="flex h-[22px] items-center gap-2">
        <span className="grid size-5 flex-none place-items-center text-[#C83131]">
          <ClockIcon className="size-5" />
        </span>
        <span className="truncate text-[12px] font-medium leading-[18px] text-[#C83131]">{t.history.eventsTitle}</span>
      </div>
      <div className="flex flex-col gap-0.5 pe-[30px] text-[12px]">
        <span className="font-medium leading-[16px] text-ink">{event.message}</span>
        <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="leading-[18px] text-ink">{`${clock(at)} ${date(at)}`}</span>
      </div>
    </div>
  );
}
