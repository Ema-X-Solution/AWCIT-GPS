'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';

const field =
  'w-full rounded-xl bg-shell-2 px-4 py-3 text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:bg-shell focus:ring-2 focus:ring-brand';

/** Asks for a recovery link. The answer is the same whether the address has an account or not. */
export default function ForgotPasswordPage() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
    } catch {
      // The same sentence either way: a refusal here must not say whether the account exists.
    } finally {
      setBusy(false);
      setSent(true);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-shell-2 p-4">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="w-full max-w-sm rounded-3xl bg-shell p-6 shadow-xl ring-1 ring-line sm:p-8">
        <div className="flex justify-center">
          <Logo className="h-14 max-w-[11rem] sm:h-16" />
        </div>
        <h1 className="mt-5 text-xl font-bold text-ink">{t.login.forgotTitle}</h1>
        {sent ? (
          <p role="status" className="mt-5 text-sm text-ink-dim">{t.login.forgotSent}</p>
        ) : (
          <>
            <label className="mt-5 block">
              <span className="mb-2 block text-sm font-medium text-ink">{t.login.email}</span>
              <input className={field} type="email" dir="ltr" autoComplete="username" required
                value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button disabled={busy} className="mt-6 w-full rounded-xl bg-brand py-3 font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">
              {t.login.forgotSubmit}
            </button>
          </>
        )}
        <Link href="/login" className="mt-4 block text-center text-sm font-medium text-brand-ink hover:underline">
          {t.login.backToLogin}
        </Link>
      </form>
    </div>
  );
}
