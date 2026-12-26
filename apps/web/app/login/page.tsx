'use client';

import { BrandLogo } from '@/components/brand-logo';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useRegistration } from '@/lib/use-registration';
import { PasswordField } from '@/components/password-field';
import { InstallApp } from '@/components/pwa';
import { ThemePicker } from '@/components/theme';

type LoginResult = { userId?: string; twoFactorRequired?: boolean; challenge?: string; twoFactorSetupRequired?: boolean };
type VerifyResult = { userId: string; method: 'totp' | 'recovery'; recoveryCodesLeft?: number };

/** Kthimi pas hyrjes (p.sh. te /share kur u nda një faturë pa qenë i kyçur); vetëm shtigje të brendshme. */
function nextPath() {
  if (typeof window === 'undefined') return '/';
  const n = new URLSearchParams(window.location.search).get('next') ?? '';
  return /^\/(?![/\\])/.test(n) && !n.startsWith('/login') ? n : '/';
}

export default function LoginPage() {
  const registration = useRegistration();
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Hapi i dytë: fjalëkalimi u pranua, pritet kodi nga aplikacioni */
  const [challenge, setChallenge] = useState<string>();
  const [useRecovery, setUseRecovery] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<LoginResult>('/auth/login', { method: 'POST', json: { email: f.get('email'), password: f.get('password') } });
      if (r.twoFactorRequired && r.challenge) setChallenge(r.challenge);
      else router.push(r.twoFactorSetupRequired ? '/settings?2fa=required' : nextPath());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '');
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<VerifyResult>('/auth/login/verify', { method: 'POST', json: { challenge, code } });
      // Me kod rezervë: kujtoji sa kanë mbetur, te Cilësimet mund të krijojë të reja.
      router.push(r.method === 'recovery' ? `/settings?recovery=${r.recoveryCodesLeft ?? 0}` : nextPath());
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      if (msg.includes('skadoi')) setChallenge(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-12 max-w-sm px-4 sm:mt-24">
      <BrandLogo />
      <div className="mb-6 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Kyçu në llogari</h1>
        <ThemePicker compact />
      </div>
      {!challenge ? (
        <form onSubmit={onSubmit} className="card space-y-4">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="input" id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <PasswordField name="password" label="Fjalëkalimi" />
          <Link className="block text-sm text-blue-700 underline" href="/forgot-password">Kam harruar fjalëkalimin</Link>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button className="btn w-full" disabled={busy}>{busy ? 'Duke u kyçur…' : 'Kyçu'}</button>
        </form>
      ) : (
        <form onSubmit={onVerify} className="card space-y-4" key={useRecovery ? 'rc' : 'totp'}>
          <div>
            <h2 className="font-semibold">Verifikimi me dy hapa</h2>
            <p className="mt-1 text-sm text-slate-600">
              {useRecovery
                ? 'Shkruaj një nga kodet rezervë që ruajte kur e aktivizove. Secili kod përdoret vetëm një herë.'
                : 'Hap aplikacionin e autentifikimit në telefon dhe shkruaj kodin 6-shifror për Klemora.'}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="code">{useRecovery ? 'Kodi rezervë' : 'Kodi'}</label>
            <input
              className="input text-center font-mono text-lg tracking-widest" id="code" name="code" required autoFocus
              {...(useRecovery
                ? { placeholder: 'xxxxx-xxxxx', autoComplete: 'off', maxLength: 20 }
                : { placeholder: '000000', inputMode: 'numeric' as const, autoComplete: 'one-time-code', pattern: '\\s*\\d{3}\\s*\\d{3}\\s*', maxLength: 8 })}
            />
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button className="btn w-full" disabled={busy}>{busy ? 'Duke verifikuar…' : 'Verifiko'}</button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-blue-700 underline" onClick={() => { setUseRecovery(!useRecovery); setError(undefined); }}>
              {useRecovery ? 'Përdor kodin nga aplikacioni' : 'S’e kam telefonin: përdor kodin rezervë'}
            </button>
            <button type="button" className="text-slate-500 underline" onClick={() => { setChallenge(undefined); setError(undefined); setUseRecovery(false); }}>
              Mbrapa
            </button>
          </div>
        </form>
      )}
      {registration === 'open' && <p className="mt-4 text-sm text-slate-600">
        Zyrë e re? <Link href="/register" className="text-blue-700 underline">Regjistrohu</Link>
      </p>}
      {!challenge && <Link className="btn-secondary mt-4 w-full" href="/tablet">Aktivizo tabletin e kuzhinës ose banakut</Link>}
      <div className="mt-5 text-right text-sm"><InstallApp /></div>
    </main>
  );
}
