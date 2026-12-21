'use client';

import { BrandLogo } from '@/components/brand-logo';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useRegistration } from '@/lib/use-registration';
import { PasswordField } from '@/components/password-field';
import { ThemePicker } from '@/components/theme';

export default function RegisterPage() {
  const status = useRegistration();
  if (status === 'open') return <RegisterForm />;
  return (
    <main className="mx-auto max-w-md px-5 py-16">
      <BrandLogo />
      <p role="status" className="mb-4">
        {status === 'loading' ? 'Po kontrollojmë regjistrimin…'
          : status === 'closed' ? 'Regjistrimi publik është mbyllur. Nëse ke ftesë, përdor lidhjen e ftesës.'
          : 'Nuk mund të kontrollojmë regjistrimin. Rifresko faqen për të provuar përsëri.'}
      </p>
      <Link href="/login" className="underline">Kthehu te kyçja</Link>
    </main>
  );
}

function RegisterForm() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (f.password !== f.confirmPassword) {
      setError('Fjalëkalimet nuk përputhen.');
      return;
    }
    delete f.confirmPassword;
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
    <main className="mx-auto mt-10 max-w-sm px-4 sm:mt-16">
      <div className="mb-6 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Regjistro zyrën e kontabilitetit</h1>
        <ThemePicker compact />
      </div>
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
        <PasswordField name="password" label="Fjalëkalimi (të paktën 12 karaktere)" fresh />
        <PasswordField name="confirmPassword" label="Konfirmo fjalëkalimin" fresh />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>Krijo llogarinë</button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Ke llogari? <Link href="/login" className="text-blue-700 underline">Kyçu</Link>
      </p>
    </main>
  );
}
