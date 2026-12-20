'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useQueryParams } from '../reports/shell';

type Row = { id: string; at: string; action: string; entity: string; entityId: string | null; data: unknown; userId: string | null; userName: string | null; userEmail: string | null };
type Page = { total: number; page: number; pageSize: number; rows: Row[]; filters: { entities: string[]; actions: string[]; users: { id: string; name: string; email: string }[] } };

const ENTITY: Record<string, string> = {
  invoice: 'Faturë', credit_note: 'Notë krediti', journal_entry: 'Regjistrim kontabël', cash_document: 'Mandat arke', cash_register: 'Arkë', cash_shift: 'Turn arke',
  bank_account: 'Llogari bankare', bank_statement: 'Ekstrakt bankar', bank_transaction: 'Transaksion bankar', business: 'Biznesi', customs_declaration: 'Deklaratë doganore',
  partner: 'Partner', payroll_run: 'Listëpagesë', employee: 'Punonjës', fixed_asset: 'Aset fiks', asset: 'Aset fiks', declaration: 'Deklaratë', tax_declaration: 'Deklaratë',
  fiscal_coupon: 'Kupon fiskal', fiscal_device: 'Pajisje fiskale', item: 'Artikull', stock_document: 'Dokument magazine', fiscal_period: 'Periudhë', member: 'Përdorues', invitation: 'Ftesë',
  reminder_settings: 'Kujtesat', account: 'Llogari', client_document: 'Dokument i klientit', document_request: 'Kërkesë për dokument', calendar_event: 'Afat në kalendar',
};
const ACTION: Record<string, string> = {
  send_started: 'nisi dërgimin', send_sent: 'dërgimi u konfirmua', send_pending: 'dërgimi mbeti në pritje',
  send_rejected: 'dërgimi u refuzua', offline_sync: 'sinkronizoi shitjen pa lidhje',
  create: 'krijoi', create_draft: 'krijoi draftin', update_draft: 'ndryshoi draftin', delete_draft: 'fshiu draftin', issue: 'lëshoi', cancel: 'anuloi', post: 'postoi',
  reverse: 'stornoi', update: 'ndryshoi', delete: 'fshiu', email: 'dërgoi me email', attach: 'bashkëngjiti skedar', detach: 'fshiu bashkëngjitjen', open: 'hapi', close: 'mbylli',
  file: 'shënoi dorëzimin', create_posted: 'krijoi dhe postoi', import: 'importoi', match: 'përputhi', accept: 'pranoi',
  upload: 'ngarkoi', process: 'përpunoi', reject: 'refuzoi', withdraw: 'tërhoqi', fulfill: 'shënoi të plotësuar', reopen: 'rihapi', done: 'shënoi të kryer', undone: 'rihapi afatin',
};
const LINK: Record<string, (b: string, id: string) => string> = {
  invoice: (b, id) => `/b/${b}/invoices/${id}`, credit_note: (b, id) => `/b/${b}/credit-notes/${id}`, cash_document: (b, id) => `/b/${b}/cash/${id}`,
  fixed_asset: (b, id) => `/b/${b}/assets/${id}`, asset: (b, id) => `/b/${b}/assets/${id}`,
};
const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso.replace(' ', 'T')));

/** Të dhënat e veprimit në një rresht: çelës = vlerë, pa objektet e gjata. */
function summary(data: unknown) {
  if (!data || typeof data !== 'object') return '';
  return Object.entries(data as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? (Array.isArray(v) ? `${v.length} rreshta` : '{…}') : String(v)}`)
    .join(' · ');
}

function Audit() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ from: '', to: '', userId: '', entity: '', action: '', q: '', page: '1' });
  const [data, setData] = useState<Page>();
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v));
    api<Page>(`/businesses/${businessId}/audit-log?${p}`).then(setData, (e) => setError(e.message));
  }, [businessId, q.from, q.to, q.userId, q.entity, q.action, q.q, q.page]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<typeof q>) => setQ({ ...patch, page: '1' });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Gjurmët e veprimeve</h1>
        <p className="text-sm text-slate-600">Çdo veprim i regjistruar në këtë biznes: kush, kur dhe çfarë. Gjurmët nuk ndryshohen dhe nuk fshihen.</p>
      </div>
      <div className="card flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="f-from">Nga</label><input id="f-from" type="date" className="input w-40" value={q.from} onChange={(e) => set({ from: e.target.value })} /></div>
        <div><label className="label" htmlFor="f-to">Deri</label><input id="f-to" type="date" className="input w-40" value={q.to} onChange={(e) => set({ to: e.target.value })} /></div>
        <div>
          <label className="label" htmlFor="f-user">Përdoruesi</label>
          <select id="f-user" className="input w-48" value={q.userId} onChange={(e) => set({ userId: e.target.value })}>
            <option value="">Të gjithë</option>
            {data?.filters.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="f-entity">Dokumenti</label>
          <select id="f-entity" className="input w-48" value={q.entity} onChange={(e) => set({ entity: e.target.value })}>
            <option value="">Të gjitha</option>
            {data?.filters.entities.map((x) => <option key={x} value={x}>{ENTITY[x] ?? x}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="f-action">Veprimi</label>
          <select id="f-action" className="input w-44" value={q.action} onChange={(e) => set({ action: e.target.value })}>
            <option value="">Të gjitha</option>
            {data?.filters.actions.map((x) => <option key={x} value={x}>{ACTION[x] ?? x}</option>)}
          </select>
        </div>
        <div><label className="label" htmlFor="f-q">Kërko në të dhëna</label><input id="f-q" className="input w-48" defaultValue={q.q} placeholder="p.sh. numri i faturës" onKeyDown={(e) => e.key === 'Enter' && set({ q: e.currentTarget.value })} /></div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {data && (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th className="w-44">Koha</th><th>Përdoruesi</th><th>Veprimi</th><th>Të dhënat</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap tabular-nums text-slate-600">{when(r.at)}</td>
                  <td>{r.userName ?? <span className="text-slate-400">sistemi</span>}</td>
                  <td>
                    {ACTION[r.action] ?? r.action}{' '}
                    {r.entityId && LINK[r.entity] ? <Link className="text-blue-700 hover:underline" href={LINK[r.entity](businessId, r.entityId)}>{ENTITY[r.entity] ?? r.entity}</Link> : (ENTITY[r.entity] ?? r.entity)}
                  </td>
                  <td className="max-w-xl text-xs text-slate-600">
                    <button className="text-left hover:text-slate-900" onClick={() => setOpen(open === r.id ? undefined : r.id)}>
                      {open === r.id ? <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.data, null, 2)}</pre> : <span className="line-clamp-2">{summary(r.data) || '—'}</span>}
                    </button>
                  </td>
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={4} className="text-center text-slate-500">Asnjë veprim me këta filtra.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <div className="flex items-center gap-3 text-sm">
          <button className="btn-secondary" disabled={data.page <= 1} onClick={() => setQ({ page: String(data.page - 1) })}>← Para</button>
          <span className="text-slate-600">Faqja {data.page} nga {pages} · {data.total} veprime</span>
          <button className="btn-secondary" disabled={data.page >= pages} onClick={() => setQ({ page: String(data.page + 1) })}>Pas →</button>
        </div>
      )}
    </div>
  );
}

export default function AuditPage() {
  return <Suspense><Audit /></Suspense>;
}
