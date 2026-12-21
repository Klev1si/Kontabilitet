'use client';

import { BrandLogo } from '@/components/brand-logo';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';

export default function ForgotPassword() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get('email');
    setBusy(true);
    setError('');
    try {
      await api('/auth/forgot-password', { method: 'POST', json: { email } });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto mt-12 max-w-sm space-y-5 px-4">
    <BrandLogo />
    <h1 className="text-2xl font-semibold">Rikupero fjalëkalimin</h1>
    {sent ? <p role="status" className="card">Nëse emaili është i regjistruar, do të marrësh një lidhje që vlen 15 minuta. Kontrollo edhe dosjen e mesazheve të padëshiruara.</p> :
      <form className="card space-y-4" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="email">Emaili i llogarisë</label>
          <input className="input" type="email" id="email" name="email" required autoComplete="email" />
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? 'Duke dërguar…' : 'Dërgo lidhjen'}</button>
      </form>}
    <Link className="block text-sm text-blue-700 underline" href="/login">Kthehu te kyçja</Link>
  </main>;
}
