'use client';
import { useT } from '@/lib/i18n';
import { Modal } from '@/components/ui/Modal';

interface Props {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The platform's delete question: one line of text and two buttons. */
export function ConfirmDialog({ title, body, confirm, cancel, onConfirm, onCancel }: Props) {
  const t = useT();
  return (
    <Modal open title={title} onClose={onCancel} closeLabel={t.common.close} width="max-w-sm">
      <p className="text-sm text-ink">{body}</p>
      <div className="mt-4 flex items-center gap-2">
        <button type="button" onClick={onConfirm}
          className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong">{confirm}</button>
        <button type="button" onClick={onCancel}
          className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{cancel}</button>
      </div>
    </Modal>
  );
}
