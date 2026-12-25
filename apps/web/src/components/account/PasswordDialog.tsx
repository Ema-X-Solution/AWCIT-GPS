'use client';
import { FormActions, FormProvider, Field } from '@/components/ui/form';
import { Modal } from '@/components/ui/Modal';
import { useT } from '@/lib/i18n';
import { usePasswordForm, type PasswordTarget } from './usePasswordForm';

const INPUT = 'h-9 w-full rounded-lg bg-shell-2 px-2.5 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-brand';

/** The account's own password, or, with `account`, an admin's reset of somebody else's. */
export function PasswordDialog({ account, onClose }: { account?: PasswordTarget; onClose: () => void }) {
  const t = useT();
  const { form, submit, error } = usePasswordForm(account, onClose);
  const input = (name: 'current' | 'next' | 'repeat', autoComplete: string) => (
    <input id={name} type="password" dir="ltr" autoComplete={autoComplete} {...form.register(name)} className={INPUT} />
  );
  return (
    <Modal open title={account ? t.account.resetPassword : t.account.changePassword} onClose={onClose} closeLabel={t.account.cancel}>
      <FormProvider {...form}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {account && <p className="text-[13px] font-semibold text-ink" dir="ltr">{account.email}</p>}
          {!account && <Field name="current" label={t.account.currentPassword}>{input('current', 'current-password')}</Field>}
          <Field name="next" label={t.account.newPassword}>{input('next', 'new-password')}</Field>
          <Field name="repeat" label={t.account.repeatPassword} hint={t.account.signsOut}>{input('repeat', 'new-password')}</Field>
          {error && <p role="alert" className="text-[12.5px] font-semibold text-danger">{error}</p>}
          <FormActions submitLabel={t.account.save} cancelLabel={t.account.cancel} onCancel={onClose} submitting={form.formState.isSubmitting} />
        </form>
      </FormProvider>
    </Modal>
  );
}
