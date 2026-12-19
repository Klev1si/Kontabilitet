'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { PasswordField } from './password-field';

export function ChangePassword() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [revision, setRevision] = useState(0);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const currentPassword = data.get('currentPassword');
    const newPassword = data.get('newPassword');
    setSaved(false);
    setError('');
    if (newPassword !== data.get('confirmPassword')) return setError('Fjalëkalimet nuk përputhen.');
    if (newPassword === currentPassword) return setError('Zgjidh një fjalëkalim të ndryshëm nga ai aktual.');
    setBusy(true);
    try {
      await api('/auth/password', { method: 'POST', json: { currentPassword, newPassword } });
      form.reset();
      setRevision(v => v + 1);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card space-y-3" onSubmit={submit}>
      <h2 className="font-semibold">Ndrysho fjalëkalimin</h2>
      <p className="text-sm text-slate-600">Pas ndryshimit do të duhet të kyçesh përsëri në pajisjet e tjera.</p>
      <fieldset key={revision} className="space-y-3" disabled={busy} onChange={() => setSaved(false)}>
        <PasswordField name="currentPassword" label="Fjalëkalimi aktual" />
        <PasswordField name="newPassword" label="Fjalëkalimi i ri (të paktën 12 karaktere)" fresh />
        <PasswordField name="confirmPassword" label="Konfirmo fjalëkalimin e ri" fresh />
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {saved && <p role="status" className="text-sm text-green-800">Fjalëkalimi u ndryshua.</p>}
      <button className="btn" disabled={busy}>{busy ? 'Duke ruajtur…' : 'Ruaj fjalëkalimin'}</button>
    </form>
  );
}
