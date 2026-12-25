'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Logo } from '@/components/ui/Logo';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';

const field =
  'w-full rounded-xl bg-shell-2 px-4 py-3 text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:bg-shell focus:ring-2 focus:ring-brand';

/** The link from the recovery email lands here; the token is spent on submit. */
function ResetForm() {
  const t = useT();
  const token = useSearchParams()?.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'form' | 'done' | 'invalid'>('form');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword: password }),
      });
      setState('done');
    } catch {
      setState('invalid');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="w-full max-w-sm rounded-3xl bg-shell p-6 shadow-xl ring-1 ring-line sm:p-8">
      <div className="flex justify-center">
        <Logo className="h-14 max-w-[11rem] sm:h-16" />
      </div>
      <h1 className="mt-5 text-xl font-bold text-ink">{t.login.resetTitle}</h1>
      {state === 'done' ? (
        <p role="status" className="mt-5 text-sm text-ink-dim">{t.login.resetDone}</p>
      ) : (
        <>
          <label className="mt-5 block">
            <span className="mb-2 block text-sm font-medium text-ink">{t.login.newPassword}</span>
            <input className={field} type="password" dir="ltr" autoComplete="new-password" required minLength={8}
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {state === 'invalid' && <p role="alert" className="mt-4 text-sm font-medium text-danger">{t.login.resetInvalid}</p>}
          <button disabled={busy || !token} className="mt-6 w-full rounded-xl bg-brand py-3 font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">
            {t.login.resetSubmit}
          </button>
        </>
      )}
      <Link href="/login" className="mt-4 block text-center text-sm font-medium text-brand-ink hover:underline">
        {t.login.backToLogin}
      </Link>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="grid min-h-dvh place-items-center bg-shell-2 p-4">
      <Suspense>
        <ResetForm />
      </Suspense>
    </div>
  );
}
