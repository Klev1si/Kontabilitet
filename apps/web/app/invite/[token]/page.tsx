'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';
import { roleText, type InvitationPreview } from '@/lib/members';

const CLOSED = {
  accepted: 'Kjo ftesë është pranuar tashmë. Kyçuni për të hyrë në biznes.',
  revoked: 'Kjo ftesë është anuluar. Kërkojini zyrës së kontabilitetit një ftesë të re.',
  expired: 'Kjo ftesë ka skaduar. Kërkojini zyrës së kontabilitetit një ftesë të re.',
} as const;

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [inv, setInv] = useState<InvitationPreview>();
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState<string>();
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = `/invitations/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    try {
      setInv(await api<InvitationPreview>(path));
    } catch {
      setNotFound(true);
    }
    setMe(await api<Me>('/auth/me').catch(() => null));
  }, [path]);
  useEffect(() => {
    load();
  }, [load]);

  async function act(fn: () => Promise<{ businessId: string }>) {
    setBusy(true);
    setError(undefined);
    try {
      const r = await fn();
      router.push(`/b/${r.businessId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const accept = () => api<{ businessId: string }>(`${path}/accept`, { method: 'POST' });

  async function onLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get('password');
    await act(async () => {
      await api('/auth/login', { method: 'POST', json: { email: inv!.email, password } });
      return accept();
    });
  }

  async function onRegister(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) {
      setError('Fjalëkalimet nuk përputhen');
      return;
    }
    await act(() => api<{ businessId: string }>(`${path}/register`, { method: 'POST', json: { fullName: f.get('fullName'), password: f.get('password') } }));
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    setMe(null);
  }

  const sameUser = me && inv && me.email.toLowerCase() === inv.email.toLowerCase();

  return (
    <main className="mx-auto mt-16 max-w-md px-4 pb-16">
      <div className="mb-6 text-lg font-semibold text-blue-800">KM Kontabiliteti</div>

      {notFound && (
        <div className="card space-y-3">
          <h1 className="text-xl font-semibold">Ftesa nuk u gjet</h1>
          <p className="text-slate-600">Lidhja mund të jetë e paplotë ose është zëvendësuar nga një ftesë më e re. Kontrolloni email-in e fundit ose kërkoni një ftesë të re.</p>
          <Link href="/login" className="text-blue-700 underline">Shko te kyçja</Link>
        </div>
      )}

      {inv && (
        <div className="card space-y-5">
          <div>
            <h1 className="text-xl font-semibold">Ftesë për {inv.businessName}</h1>
            <p className="mt-2 text-slate-600">
              <strong className="text-slate-800">{inv.invitedBy}</strong> nga {inv.firmName} ju fton të keni qasje si <strong className="text-slate-800">{inv.roleName}</strong>.
            </p>
            {roleText(inv.roleKey) && <p className="mt-2 rounded-md bg-slate-50 p-3 text-sm text-slate-600">{roleText(inv.roleKey)}</p>}
          </div>

          {inv.status !== 'pending' ? (
            <div className="space-y-3">
              <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">{CLOSED[inv.status]}</p>
              <Link href="/login" className="btn w-full">Kyçu</Link>
            </div>
          ) : me === undefined ? (
            <p className="text-sm text-slate-500">Duke kontrolluar…</p>
          ) : me && !sameUser ? (
            <div className="space-y-3 text-sm">
              <p className="rounded-md bg-amber-50 p-3 text-amber-800">
                Jeni kyçur si <strong>{me.email}</strong>, ndërsa ftesa është për <strong>{inv.email}</strong>.
              </p>
              <button type="button" className="btn w-full" onClick={logout}>Dil dhe vazhdo si {inv.email}</button>
            </div>
          ) : sameUser ? (
            <button type="button" className="btn w-full" disabled={busy} onClick={() => act(accept)}>
              {busy ? 'Duke pranuar…' : `Prano ftesën si ${me!.fullName}`}
            </button>
          ) : inv.userExists ? (
            <form onSubmit={onLogin} className="space-y-4">
              <p className="text-sm text-slate-600">Ky email ka tashmë llogari. Kyçuni për ta pranuar ftesën.</p>
              <div>
                <label className="label" htmlFor="email">Email</label>
                <input className="input bg-slate-50" id="email" value={inv.email} readOnly />
              </div>
              <div>
                <label className="label" htmlFor="password">Fjalëkalimi</label>
                <input className="input" id="password" name="password" type="password" required autoComplete="current-password" autoFocus />
              </div>
              <button className="btn w-full" disabled={busy}>{busy ? 'Duke u kyçur…' : 'Kyçu dhe prano'}</button>
            </form>
          ) : (
            <form onSubmit={onRegister} className="space-y-4">
              <p className="text-sm text-slate-600">Krijoni llogarinë tuaj. Do të hyni me email-in <strong>{inv.email}</strong>.</p>
              <div>
                <label className="label" htmlFor="fullName">Emri dhe mbiemri</label>
                <input className="input" id="fullName" name="fullName" required minLength={2} autoComplete="name" autoFocus />
              </div>
              <div>
                <label className="label" htmlFor="password">Fjalëkalimi</label>
                <input className="input" id="password" name="password" type="password" required minLength={10} autoComplete="new-password" />
                <p className="mt-1 text-xs text-slate-500">Të paktën 10 karaktere.</p>
              </div>
              <div>
                <label className="label" htmlFor="confirm">Përsërite fjalëkalimin</label>
                <input className="input" id="confirm" name="confirm" type="password" required minLength={10} autoComplete="new-password" />
              </div>
              <button className="btn w-full" disabled={busy}>{busy ? 'Duke krijuar…' : 'Krijo llogarinë dhe prano'}</button>
            </form>
          )}

          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          {inv.status === 'pending' && <p className="text-xs text-slate-500">Ftesa vlen deri më {fmtDate(String(inv.expiresAt).slice(0, 10))}.</p>}
        </div>
      )}
    </main>
  );
}
