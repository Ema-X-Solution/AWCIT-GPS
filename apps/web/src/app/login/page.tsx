'use client';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Logo } from '@/components/ui/Logo';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { api } from '@/lib/api';
import { setToken } from '@/lib/auth';
import { useT } from '@/lib/i18n';

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(false);
    try {
      const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      setToken(r.token);
      router.replace('/');
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  const field = 'w-full rounded-xl border border-navy-700 bg-navy-950 px-4 py-3 text-white outline-none focus:border-electric';
  return (
    <div className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,var(--color-navy-800),var(--color-navy-950)_70%)] p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-3xl border border-navy-700 bg-navy-900/80 p-8 shadow-2xl backdrop-blur">
        <div className="flex justify-center pb-2"><Logo className="h-20 max-w-[16rem]" /></div>
        <h1 className="text-center text-xl font-bold text-white">{t.login.title}</h1>
        <div className="flex justify-center"><LanguageSwitcher /></div>
        <label className="block space-y-1.5 text-sm">
          <span>{t.login.email}</span>
          <input className={field} type="email" dir="ltr" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm">
          <span>{t.login.password}</span>
          <input className={field} type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="text-sm text-danger">{t.login.error}</p>}
        <button disabled={busy} className="w-full rounded-xl bg-electric py-3 font-bold text-white transition hover:bg-electric-600 disabled:opacity-60">
          {t.login.submit}
        </button>
      </form>
    </div>
  );
}
