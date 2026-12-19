'use client';

import { useParams } from 'next/navigation';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { BusinessCtx } from '@/components/business-context';
import { matchesAccess, permissionChanges, roleText, sortRoles, type InviteResult, type UsersOverview, type Member, type Role } from '@/lib/members';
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
      <div className="flex flex-wrap gap-2">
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
  const [query, setQuery] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [factor, setFactor] = useState('');
  const [change, setChange] = useState<{ member: Member; before: Role; after: Role; businessId: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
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
      if (e instanceof ApiError && [404, 409].includes(e.status)) await load();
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
  const admins = data?.firmAdmins.filter((a) => matchesAccess(a, query, filterRole, factor)) ?? [];
  const members = data?.members.filter((m) => matchesAccess(m, query, filterRole, factor)) ?? [];
  const diff = change && permissionChanges(change.before.permissions, change.after.permissions);
  const label = (key: string) => data?.permissionLabels[key] ?? key;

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
        <h2 className="px-6 pt-5 font-medium">Me qasje {data && <span aria-live="polite">({admins.length + members.length})</span>}</h2>
        <div className="grid gap-3 px-6 py-3 sm:grid-cols-3">
          <input className="input" type="search" aria-label="Kërko sipas emrit ose email-it" placeholder="Emri ose email-i" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="input" aria-label="Filtro sipas rolit" value={filterRole} onChange={(e) => setFilterRole(e.target.value)}>
            <option value="">Të gjitha rolet</option>
            <option value="firm_owner">{FIRM_ROLE.owner}</option>
            <option value="firm_admin">{FIRM_ROLE.admin}</option>
            {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
          </select>
          <select className="input" aria-label="Verifikimi me dy hapa" value={factor} onChange={(e) => setFactor(e.target.value)}>
            <option value="">Verifikimi me dy hapa</option>
            <option value="on">Aktiv</option>
            <option value="off">Joaktiv</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="table access-list mt-2">
            <thead>
              <tr><th className="pl-6">Emri</th><th>Email</th><th>Roli</th><th>2FA</th><th>Që nga</th><th className="pr-6" /></tr>
            </thead>
            <tbody>
              {admins.map((a) => (
                <tr key={a.userId}>
                  <td className="pl-6 font-medium">{a.fullName}</td>
                  <td className="text-slate-600">{a.email}</td>
                  <td data-field="Roli"><span>{FIRM_ROLE[a.role]} <span className="text-slate-500">· qasje e plotë në çdo biznes të zyrës</span></span></td>
                  <td data-field="2FA">{a.twoFactorEnabled ? 'Aktiv' : 'Joaktiv'}</td>
                  <td />
                  <td className="pr-6" />
                </tr>
              ))}
              {members.map((m) => (
                <tr key={m.userId}>
                  <td className="pl-6 font-medium">{m.fullName}</td>
                  <td className="text-slate-600">{m.email}</td>
                  <td data-field="Roli">
                    {m.userId === me && !isAdmin ? (
                      <span>{m.roleName} <span className="text-slate-500">· ju (rolin tuaj e ndryshon zyra)</span></span>
                    ) : (
                    <select
                      className="input max-w-60 py-1"
                      value={m.roleKey}
                      aria-label={`Roli i ${m.fullName}`}
                      onChange={(e) => {
                        const before = roles.find((r) => r.key === m.roleKey);
                        const after = roles.find((r) => r.key === e.target.value);
                        if (before && after) {
                          setChange({ member: m, before, after, businessId });
                          dialog.current?.showModal();
                        }
                      }}
                    >
                      {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                    </select>
                    )}
                  </td>
                  <td data-field="2FA">{m.twoFactorEnabled ? 'Aktiv' : 'Joaktiv'}</td>
                  <td data-field="Që nga" className="whitespace-nowrap tabular-nums text-slate-600">{fmtDate(m.since.slice(0, 10))}</td>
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
              {data && !members.length && !admins.length && (
                <tr><td colSpan={6} className="pl-6 text-slate-500">Nuk u gjet asnjë përdorues.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <dialog ref={dialog} aria-labelledby="change-role" onClose={() => setChange(undefined)}
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="m-auto max-h-[85dvh] w-[min(36rem,94vw)] rounded-xl p-5 shadow-xl backdrop:bg-slate-900/40">
        {change && diff && (
          <div className="space-y-4 text-sm">
            <h2 id="change-role" className="text-lg font-semibold">Ndrysho rolin për {change.member.fullName}</h2>
            <p className="break-words">{change.member.email} · {change.before.name} → {change.after.name}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {[{ title: 'Fiton', keys: diff.gained }, { title: 'Humb', keys: diff.lost }].map(({ title, keys }) => (
                <div key={title}>
                  <h3 className="font-semibold">{title}</h3>
                  {keys.length ? (
                    <ul className="list-disc pl-5">{keys.map((key) => <li key={key}>{label(key)}</li>)}</ul>
                  ) : 'Asnjë leje'}
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" disabled={busy} onClick={() => dialog.current?.close()}>Anulo</button>
              <button className="btn" disabled={busy || change.businessId !== businessId} onClick={async () => {
                setBusy(true);
                await run(() => api(`${base}/users/${change.member.userId}`, {
                  method: 'PUT', json: { roleKey: change.after.key, expectedRoleKey: change.before.key },
                }));
                setBusy(false);
                dialog.current?.close();
              }}>Konfirmo ndryshimin</button>
            </div>
          </div>
        )}
      </dialog>

      {data && data.invitations.length > 0 && (
        <section className="card p-0">
          <h2 className="px-6 pt-5 font-medium">Ftesat në pritje</h2>
          <div className="overflow-x-auto">
            <table className="table access-list mt-2">
              <thead>
                <tr><th className="pl-6">Email</th><th>Roli</th><th>Ftuar nga</th><th>Vlen deri</th><th className="pr-6" /></tr>
              </thead>
              <tbody>
                {data.invitations.map((i) => (
                  <tr key={i.id}>
                    <td className="pl-6">{i.email}</td>
                    <td data-field="Roli">{i.roleName}</td>
                    <td data-field="Ftuar nga" className="text-slate-600">{i.invitedBy}</td>
                    <td data-field="Vlen deri" className={`whitespace-nowrap tabular-nums ${i.expired ? 'font-medium text-red-700' : 'text-slate-600'}`}>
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
              <dd className="text-slate-600">
                {roleText(r.key)}
                <details className="mt-1">
                  <summary className="cursor-pointer text-blue-700">Shiko lejet ({r.permissions.length})</summary>
                  <ul className="mt-2 list-disc pl-5 sm:columns-2">
                    {r.permissions.map((key) => <li key={key}>{label(key)}</li>)}
                  </ul>
                </details>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-slate-500">Lejet zbatohen edhe nga baza e të dhënave, jo vetëm nga menyja.</p>
      </section>
    </div>
  );
}
