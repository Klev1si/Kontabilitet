'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError(undefined);
    try {
      await api('/auth/register', { method: 'POST', json: f });
      router.push('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-6 text-2xl font-semibold">Regjistro zyrën e kontabilitetit</h1>
      <form onSubmit={onSubmit} className="card space-y-4">
        <div>
          <label className="label" htmlFor="firmName">Emri i zyrës</label>
          <input className="input" id="firmName" name="firmName" required />
        </div>
        <div>
          <label className="label" htmlFor="fullName">Emri dhe mbiemri</label>
          <input className="input" id="fullName" name="fullName" required />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required />
        </div>
        <div>
          <label className="label" htmlFor="password">Fjalëkalimi (të paktën 10 karaktere)</label>
          <input className="input" id="password" name="password" type="password" minLength={10} required autoComplete="new-password" />
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>Krijo llogarinë</button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Ke llogari? <Link href="/login" className="text-blue-700 underline">Kyçu</Link>
      </p>
    </main>
  );
}
