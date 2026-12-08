'use client';

import { useParams } from 'next/navigation';
import { useCallback, useContext, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { BusinessCtx } from '@/components/business-context';
import { roleText, sortRoles, type InviteResult, type UsersOverview } from '@/lib/members';
import { fmtDate } from '@/lib/dashboard';

const FIRM_ROLE = { owner: 'Pronar i zyrës', admin: 'Administrator i zyrës' } as const;

/** Lidhja e ftesës me butonin "Kopjo", sidomos kur email-i nuk dërgohet. */
function LinkBox({ r, onClose }: { r: InviteResult; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const tone = r.emailStatus === 'sent' ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50';
  return (
    <div className={`rounded-md border p-4 text-sm ${tone}`} role="status">
      <div className="mb-2 font-medium">
        {r.emailStatus === 'sent' && `Ftesa u dërgua te ${r.email}.`}
        {r.emailStatus === 'logged' && `Ftesa për ${r.email} u krijua, por email-i nuk u dërgua: serveri nuk ka SMTP.`}
        {r.emailStatus === 'failed' && `Ftesa për ${r.email} u krijua, por dërgimi i email-it dështoi${r.emailError ? `: ${r.emailError}` : ''}.`}
      </div>
      <p className="mb-2 text-slate-600">
        {r.emailStatus === 'sent' ? 'Nëse nuk i vjen, mund t’ia dërgoni vetë këtë lidhje' : 'Dërgojani vetë këtë lidhje'} (vlen deri më {fmtDate(r.expiresAt.slice(0, 10))}, vetëm një herë):
      </p>
      <div className="flex gap-2">
        <input className="input font-mono text-xs" readOnly value={r.link} onFocus={(e) => e.currentTarget.select()} aria-label="Lidhja e ftesës" />
        <button
          type="button"
          className="btn-secondary whitespace-nowrap"
          onClick={async () => {
            await navigator.clipboard.writeText(r.link).catch(() => undefined);
            setCopied(true);
          }}
        >
          {copied ? 'U kopjua' : 'Kopjo'}
        </button>
        <button type="button" className="btn-secondary" onClick={onClose} aria-label="Mbyll">✕</button>
      </div>
    </div>
  );
}

export default function UsersPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useContext(BusinessCtx);
  const [data, setData] = useState<UsersOverview>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<InviteResult>();
  const [roleKey, setRoleKey] = useState('client_owner');
  const [busy, setBusy] = useState(false);
  const base = `/businesses/${businessId}`;

  // Pronari/administratori i zyrës dhe kontabilisti kryesor (leja members.manage)
  const isAdmin = !!business?.access?.role.startsWith('firm_');
  const canManage = isAdmin || !!business?.access?.permissions.includes('members.manage');
  const [me, setMe] = useState<string>();
  const load = useCallback(() => api<UsersOverview>(`${base}/users`).then(setData, (e) => setError(e.message)), [base]);
  useEffect(() => {
    if (canManage) load();
  }, [canManage, load]);
  useEffect(() => { api<{ id: string }>('/auth/me').then((m) => setMe(m.id), () => undefined); }, []);

  async function run(fn: () => Promise<unknown>) {
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = new FormData(form).get('email');
    setBusy(true);
    await run(async () => {
      const r = await api<InviteResult>(`${base}/invitations`, { method: 'POST', json: { email, roleKey } });
      setResult(r);
      form.reset();
    });
    setBusy(false);
  }

  if (business?.access && !canManage) {
    return <p className="card text-slate-600">Përdoruesit e biznesit i menaxhon pronari ose administratori i zyrës dhe kontabilisti kryesor.</p>;
  }

  const roles = data ? sortRoles(data.roles) : [];
  const roleName = (k: string) => roles.find((r) => r.key === k)?.name ?? k;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Përdoruesit</h1>
        <p className="text-sm text-slate-500">Kush ka qasje në {business?.name ?? 'këtë biznes'} dhe çfarë mund të bëjë.</p>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

      <form onSubmit={onInvite} className="card space-y-4">
        <h2 className="font-medium">Fto një përdorues</h2>
        <div className="grid gap-4 sm:grid-cols-[1fr_16rem_auto] sm:items-end">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="input" id="email" name="email" type="email" required placeholder="emri@biznesi.com" autoComplete="off" />
          </div>
          <div>
            <label className="label" htmlFor="role">Roli</label>
            <select className="input" id="role" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
              {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
            </select>
          </div>
          <button className="btn" disabled={busy || !data}>{busy ? 'Duke dërguar…' : 'Dërgo ftesën'}</button>
        </div>
        <p className="text-sm text-slate-600">{roleText(roleKey)}</p>
        {result && <LinkBox r={result} onClose={() => setResult(undefined)} />}
      </form>

      <section className="card p-0">
        <h2 className="px-6 pt-5 font-medium">Me qasje</h2>
        <div className="overflow-x-auto">
          <table className="table mt-2">
            <thead>
              <tr><th className="pl-6">Emri</th><th>Email</th><th>Roli</th><th>Që nga</th><th className="pr-6" /></tr>
            </thead>
            <tbody>
              {data?.firmAdmins.map((a) => (
                <tr key={a.userId}>
                  <td className="pl-6 font-medium">{a.fullName}</td>
                  <td className="text-slate-600">{a.email}</td>
                  <td>{FIRM_ROLE[a.role]} <span className="text-slate-500">· qasje e plotë në çdo biznes të zyrës</span></td>
                  <td />
                  <td className="pr-6" />
                </tr>
              ))}
              {data?.members.map((m) => (
                <tr key={m.userId}>
                  <td className="pl-6 font-medium">{m.fullName}</td>
                  <td className="text-slate-600">{m.email}</td>
                  <td>
                    {m.userId === me && !isAdmin ? (
                      <span>{m.roleName} <span className="text-slate-500">· ju (rolin tuaj e ndryshon zyra)</span></span>
                    ) : (
                    <select
                      className="input max-w-60 py-1"
                      value={m.roleKey}
                      aria-label={`Roli i ${m.fullName}`}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (confirm(`T’i ndryshohet roli ${m.fullName} në "${roleName(next)}"?`)) {
                          run(() => api(`${base}/users/${m.userId}`, { method: 'PUT', json: { roleKey: next } }));
                        }
                      }}
                    >
                      {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                    </select>
                    )}
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-slate-600">{fmtDate(m.since.slice(0, 10))}</td>
                  <td className="pr-6 text-right">
                    {!(m.userId === me && !isAdmin) && <button
                      type="button"
                      className="text-sm text-red-700 hover:underline"
                      onClick={() => confirm(`T’i hiqet qasja ${m.fullName} në këtë biznes?`) && run(() => api(`${base}/users/${m.userId}`, { method: 'DELETE' }))}
                    >
                      Hiq qasjen
                    </button>}
                  </td>
                </tr>
              ))}
              {data && data.members.length === 0 && (
                <tr><td colSpan={5} className="pl-6 text-slate-500">Askush tjetër nuk ka qasje ende. Ftoni pronarin e biznesit ose arkëtarin.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {data && data.invitations.length > 0 && (
        <section className="card p-0">
          <h2 className="px-6 pt-5 font-medium">Ftesat në pritje</h2>
          <div className="overflow-x-auto">
            <table className="table mt-2">
              <thead>
                <tr><th className="pl-6">Email</th><th>Roli</th><th>Ftuar nga</th><th>Vlen deri</th><th className="pr-6" /></tr>
              </thead>
              <tbody>
                {data.invitations.map((i) => (
                  <tr key={i.id}>
                    <td className="pl-6">{i.email}</td>
                    <td>{i.roleName}</td>
                    <td className="text-slate-600">{i.invitedBy}</td>
                    <td className={`whitespace-nowrap tabular-nums ${i.expired ? 'font-medium text-red-700' : 'text-slate-600'}`}>
                      {i.expired ? 'Ka skaduar' : fmtDate(i.expiresAt.slice(0, 10))}
                    </td>
                    <td className="space-x-4 whitespace-nowrap pr-6 text-right text-sm">
                      <button type="button" className="text-blue-700 hover:underline" onClick={() => run(async () => setResult(await api<InviteResult>(`${base}/invitations/${i.id}/resend`, { method: 'POST' })))}>
                        Ridërgo
                      </button>
                      <button type="button" className="text-red-700 hover:underline" onClick={() => confirm(`Të anulohet ftesa për ${i.email}?`) && run(() => api(`${base}/invitations/${i.id}`, { method: 'DELETE' }))}>
                        Anulo
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="mb-3 font-medium">Çfarë lejon secili rol</h2>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[14rem_1fr]">
          {roles.map((r) => (
            <div key={r.key} className="contents">
              <dt className="font-medium">{r.name}</dt>
              <dd className="text-slate-600">{roleText(r.key)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-slate-500">Lejet zbatohen edhe nga baza e të dhënave, jo vetëm nga menyja.</p>
      </section>
    </div>
  );
}
