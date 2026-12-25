'use client';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { apiErrorMessage } from '@/lib/api-error';
import { useT } from '@/lib/i18n';

export interface PasswordTarget { id: string; email: string }

export function usePasswordForm(account: PasswordTarget | undefined, onDone: () => void) {
  const t = useT();
  const [error, setError] = useState('');
  const schema = useMemo(() => z.object({
    current: account ? z.string() : z.string().min(1, t.account.currentPassword),
    next: z.string().min(8, t.account.tooShort).max(200),
    repeat: z.string(),
  }).refine((v) => v.next === v.repeat, { path: ['repeat'], message: t.account.mismatch }), [account, t]);
  const form = useZodForm(schema, { defaultValues: { current: '', next: '', repeat: '' } });

  const submit = form.handleSubmit(async ({ current, next }) => {
    setError('');
    try {
      if (account) await api(`/users/${account.id}/password`, { method: 'PUT', body: JSON.stringify({ password: next }) });
      else await api('/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
      notify.success(t.account.passwordChanged);
      onDone();
    } catch (failure) {
      setError(apiErrorMessage(failure, t));
    }
  });

  return { form, submit, error };
}
