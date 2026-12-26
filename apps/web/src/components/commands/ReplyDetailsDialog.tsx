'use client';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { useT } from '@/lib/i18n';
import { zoneClock, zoneDateText } from '@/lib/time-zone';

/** One answer, as the row and the toast hold it. */
export interface ReplyDetails {
  /** The device, or the vehicle it is fitted to. */
  device: string;
  /** When the answer reached us, or null when the row does not carry it. */
  at: string | null;
  text: string;
}

/**
 * The whole answer a device gave, in a dialog of its own.
 *
 * The table cannot hold it: a getinfo block is dozens of lines, and a cell that grows to fit it wrecks
 * every row beside it. The cell shows a mark, and the text lives here - wrapped, scrollable when long,
 * selectable, and copyable in one click.
 *
 * `dir="auto"` on the text is deliberate: the screen is Arabic, and a device answers in whatever its
 * firmware speaks. Reading an English answer through an RTL paragraph reverses its punctuation and
 * splits its numbers.
 */
export function ReplyDetailsDialog({ open, reply, onClose }: { open: boolean; reply: ReplyDetails | null; onClose: () => void }) {
  const t = useT();
  const c = t.commands;
  const [copied, setCopied] = useState(false);

  // A new answer starts uncopied, whatever the last one ended as.
  useEffect(() => { if (open) setCopied(false); }, [open, reply?.text]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply?.text ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // The browser refused the clipboard. The text is on screen and selectable, so nothing is lost.
    }
  };

  return (
    <Modal open={open && reply !== null} title={reply?.device ?? c.colReply} width="max-w-lg"
      closeLabel={t.common.close} onClose={onClose}>
      {reply && (
        <div className="flex flex-col gap-2" data-testid="reply-details">
          <p className="text-[11.5px] text-ink-dim">
            {c.colReply}{reply.at ? ` · ${zoneDateText(new Date(reply.at))} ${zoneClock(new Date(reply.at))}` : ''}
          </p>
          <div dir="auto" data-testid="reply-details-text"
            className="max-h-[45vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-shell-2 p-3 text-[12.5px] leading-6 text-ink">
            {reply.text}
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={onClose}
              className="h-[34px] rounded-lg border border-line px-[18px] text-[14px] font-medium text-ink-dim hover:bg-shell-2">
              {t.common.close}
            </button>
            <button type="button" onClick={() => void copy()} data-testid="reply-copy"
              className="h-[34px] rounded-lg border border-[#0aa5ca] bg-[#0aa5ca] px-[18px] text-[14px] font-medium text-white transition hover:bg-[#0a94b8]">
              {copied ? c.replyCopied : c.replyCopy}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
