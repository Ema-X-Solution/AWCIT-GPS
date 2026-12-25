'use client';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { useRouter } from 'next/navigation';
import { Logo } from '@/components/ui/Logo';
import { EyeIcon, EyeOffIcon } from '@/components/ui/icons';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { readError, useZodForm } from '@/components/ui/form';

const field =
  'w-full rounded-xl bg-shell-2 px-4 py-3 text-ink outline-none ring-1 ring-line transition placeholder:text-ink-dim focus:bg-shell focus:ring-2 focus:ring-brand';

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState(false);
  // A click before React has attached its handler would be a native submit. The form says POST so that
  // submit cannot put the password in the address bar and the proxy's access log, and the button stays
  // disabled until the page is live, so there is no native submit to make.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  // The two fields are required and nothing more: the sign-in keeps its own inline error for a refused
  // login, and the api is the only thing that judges the pair.
  const schema = z.object({ email: z.string().trim().min(1, t.login.email), password: z.string().min(1, t.login.password) });
  const form = useZodForm(schema, { defaultValues: { email: '', password: '' } });
  const { register, handleSubmit, formState } = form;

  const submit = handleSubmit(async (values) => {
    setError(false);
    try {
      // The api answers with the session in an HttpOnly cookie; nothing is stored on the page.
      await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: values.email, password: values.password }) });
      router.replace('/');
    } catch {
      setError(true);
    }
  });

  return (
    <div className="relative grid min-h-dvh place-items-center bg-shell-2 p-4">
      <ThemeToggle className="absolute end-4 top-4 grid size-10 place-items-center rounded-xl bg-shell text-ink-dim shadow-sm ring-1 ring-line hover:text-ink" />
      <form method="post" action="/login" onSubmit={(e) => { e.preventDefault(); void submit(); }} className="w-full max-w-sm rounded-3xl bg-shell p-6 shadow-xl ring-1 ring-line sm:p-8">
        <div className="flex justify-center">
          <Logo className="h-14 max-w-[11rem] sm:h-16" />
        </div>

        <h1 className="mt-5 text-xl font-bold text-ink">{t.login.title}</h1>

        <div className="mt-5 space-y-5">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-ink">{t.login.email}</span>
            <input className={field} type="email" dir="ltr" autoComplete="username" required {...register('email')} />
            {readError(formState.errors, 'email') && (
              <span className="mt-1 block text-[12px] font-medium text-danger">{readError(formState.errors, 'email')}</span>
            )}
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-medium text-ink">{t.login.password}</span>
            <span className="relative block [&>input]:pr-12">
              <input className={`${field}`} type={reveal ? 'text' : 'password'} dir="ltr" autoComplete="current-password" required
                {...register('password')} />
              <button type="button" onClick={() => setReveal((r) => !r)} aria-pressed={reveal}
                aria-label={reveal ? t.login.hidePassword : t.login.showPassword}
                title={reveal ? t.login.hidePassword : t.login.showPassword}
                className="absolute right-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-3 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                {reveal ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
              </button>
            </span>
          </label>
        </div>

        {error && <p className="mt-4 text-sm font-medium text-danger">{t.login.error}</p>}

        {readError(formState.errors, 'password') && (
          <p className="mt-2 text-[12px] font-medium text-danger">{readError(formState.errors, 'password')}</p>
        )}

        <button type="submit" disabled={!ready || formState.isSubmitting} className="mt-6 w-full rounded-xl bg-brand py-3 font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">
          {t.login.submit}
        </button>
      </form>
    </div>
  );
}
