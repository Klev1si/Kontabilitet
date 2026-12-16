'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, AUTH_EVENT, type AuthEvent, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';

/** Siguria e llogarisë: ndryshimi i fjalëkalimit dhe regjistri i hyrjeve/daljeve (kërkesë e ATK-së për SEF). */
export default function SecurityPage() {
  const [me, setMe] = useState<Me>();
  const [events, setEvents] = useState<AuthEvent[]>([]);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  const load = useCallback(async () => {
    const [m, e] = await Promise.all([api<Me>('/auth/me'), api<AuthEvent[]>('/auth/events')]);
    setMe(m);
    setEvents(e);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function onChange(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError(undefined);
    setDone(false);
    if (f.get('newPassword') !== f.get('confirm')) {
      setError('Fjalëkalimet e reja nuk përputhen');
      return;
    }
    try {
      await api('/auth/password', { method: 'POST', json: { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') } });
      form.reset();
      setDone(true);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const fmt = (s: string) => new Date(s).toLocaleString('sq-AL');

  return (
    <>
      <TopBar me={me} />
      <main className="mx-auto max-w-5xl space-y-6 p-6">
        <h1 className="text-2xl font-semibold">Siguria e llogarisë</h1>
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {done && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">Fjalëkalimi u ndryshua.</p>}

        <form onSubmit={onChange} className="card grid gap-4 sm:grid-cols-3">
          <h2 className="font-semibold sm:col-span-3">Ndrysho fjalëkalimin</h2>
          <div>
            <label className="label" htmlFor="currentPassword">Fjalëkalimi aktual</label>
            <input className="input" id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required />
          </div>
          <div>
            <label className="label" htmlFor="newPassword">Fjalëkalimi i ri (të paktën 12 karaktere)</label>
            <input className="input" id="newPassword" name="newPassword" type="password" autoComplete="new-password" minLength={12} required />
          </div>
          <div>
            <label className="label" htmlFor="confirm">Përsërite fjalëkalimin e ri</label>
            <input className="input" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} required />
          </div>
          <div className="sm:col-span-3">
            <button className="btn">Ndrysho</button>
          </div>
        </form>

        <section className="card">
          <h2 className="mb-3 font-semibold">Regjistri i hyrjeve dhe daljeve</h2>
          {events.length === 0 ? (
            <p className="text-sm text-slate-500">Ende asnjë ngjarje.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr><th className="py-2">Koha</th><th>Ngjarja</th><th>Email-i</th><th>IP</th><th>Shfletuesi</th></tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100">
                    <td className="py-2 whitespace-nowrap">{fmt(e.at)}</td>
                    <td className={e.kind === 'login_failed' ? 'font-medium text-red-700' : ''}>{AUTH_EVENT[e.kind]}</td>
                    <td>{e.email}</td>
                    <td className="font-mono text-xs">{e.ip ?? '—'}</td>
                    <td className="max-w-xs truncate text-xs text-slate-500" title={e.userAgent ?? ''}>{e.userAgent ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </>
  );
}
