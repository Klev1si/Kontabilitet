'use client';

import { BrandLogo } from '@/components/brand-logo';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PasswordField } from '@/components/password-field';

export default function ResetPassword() {
  const [token, setToken] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    setToken(previous => previous ?? fragment);
    if (fragment) window.history.replaceState(window.history.state, '', '/reset-password');
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const password = data.get('password');
    if (password !== data.get('confirmPassword')) return setError('Fjalëkalimet nuk përputhen.');
    setBusy(true);
    setError('');
    try {
      await api('/auth/reset-password', { method: 'POST', json: { token, password } });
      setDone(true);
      setToken('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto mt-12 max-w-sm space-y-5 px-4">
    <BrandLogo />
    <h1 className="text-2xl font-semibold">Rivendos fjalëkalimin</h1>
    {done ? <p role="status">Fjalëkalimi u ndryshua. Kyçu përsëri me fjalëkalimin e ri.</p> : token === undefined ? null : !token ?
      <p>Hap lidhjen e plotë nga emaili ose kërko një lidhje të re.</p> :
      <form className="card space-y-4" onSubmit={submit}>
        <PasswordField name="password" label="Fjalëkalimi i ri (të paktën 12 karaktere)" fresh />
        <PasswordField name="confirmPassword" label="Konfirmo fjalëkalimin" fresh />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? 'Duke ruajtur…' : 'Ruaj fjalëkalimin'}</button>
      </form>}
    <Link className="block text-sm text-blue-700 underline" href={done ? '/login' : '/forgot-password'}>{done ? 'Kyçu' : 'Kërko lidhje të re'}</Link>
  </main>;
}
