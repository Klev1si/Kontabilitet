'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, eur, INVOICE_STATUS, statusLabel, type InvoiceKind, type InvoiceStatus, type InvoiceSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const TITLE: Record<InvoiceKind, string> = { sales: 'Faturat e shitjes', purchase: 'Faturat e blerjes' };
const NEW_LABEL: Record<InvoiceKind, string> = { sales: 'Faturë e re', purchase: 'Regjistro faturë blerjeje' };
const PARTNER: Record<InvoiceKind, string> = { sales: 'Klienti', purchase: 'Furnitori' };

export function InvoiceList({ kind }: { kind: InvoiceKind }) {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [rows, setRows] = useState<InvoiceSummary[]>();
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    const q = new URLSearchParams({ kind });
    if (status) q.set('status', status);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?${q}`).then(setRows, (e) => setError(e.message));
  }, [businessId, kind, status, from, to]);

  const totals = useMemo(() => {
    const issued = (rows ?? []).filter((r) => r.status === 'issued');
    const sum = (k: 'subtotal' | 'vatTotal' | 'total') => issued.reduce((s, r) => s + Math.round(Number(r[k]) * 100), 0) / 100;
    const unpaid = issued.reduce((s, r) => s + Math.round(Number(r.total) * 100) - Math.round(Number(r.paid) * 100), 0) / 100;
    return { count: issued.length, subtotal: sum('subtotal'), vat: sum('vatTotal'), total: sum('total'), unpaid };
  }, [rows]);

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{TITLE[kind]}</h1>
        <div className="flex flex-wrap gap-2">
          {kind === 'purchase' && can('inventory.manage') && <Link className="btn-secondary" href={'/b/'+businessId+'/procurement'}>Furnizimi dhe porositë</Link>}
          {kind === 'sales' && <Link className="btn-secondary" href={'/b/'+businessId+'/commercial'}>Dokumentet komerciale</Link>}
          {kind === 'sales' && <Link className="btn-secondary" href={`/b/${businessId}/reminders`}>Kujtesat për pagesë</Link>}
          {can('invoices.create') && (
            <Link className="btn" href={`/b/${businessId}/invoices/new?kind=${kind}`}>{NEW_LABEL[kind]}</Link>
          )}
        </div>
      </div>

      <div className="card flex flex-wrap items-end gap-3 py-4">
        <div className="w-full sm:w-40">
          <label className="label" htmlFor="status">Statusi</label>
          <select id="status" className="input" value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')}>
            <option value="">Të gjitha</option>
            <option value="draft">Draft</option>
            <option value="issued">{kind === 'sales' ? 'Lëshuar' : 'Regjistruar'}</option>
            <option value="cancelled">Anuluar</option>
          </select>
        </div>
        <div className="w-full min-[400px]:w-auto min-[400px]:flex-1 sm:w-44 sm:flex-none">
          <label className="label" htmlFor="from">Nga data</label>
          <input id="from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-full min-[400px]:w-auto min-[400px]:flex-1 sm:w-44 sm:flex-none">
          <label className="label" htmlFor="to">Deri më</label>
          <input id="to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <p className="ml-auto max-sm:w-full text-sm text-slate-500">
          {kind === 'sales' ? 'Të lëshuara' : 'Të regjistruara'}: <span className="font-medium text-slate-800">{totals.count}</span> · Neto {eur(totals.subtotal)} · TVSH {eur(totals.vat)} ·{' '}
          <span className="font-medium text-slate-800">Totali {eur(totals.total)} €</span>
          {totals.unpaid > 0 && <> · <span className="text-amber-800">{kind === 'sales' ? 'Pa arkëtuar' : 'Pa paguar'} {eur(totals.unpaid)} €</span></>}
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="space-y-3 md:hidden">
        {rows?.map(r => (
          <Link key={r.id} href={`/b/${businessId}/invoices/${r.id}`}
            className="block space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm [overflow-wrap:anywhere] active:bg-blue-50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-blue-700">{r.number ?? 'Draft'}</span>
              <span className={`rounded px-2 py-1 text-xs ${INVOICE_STATUS[r.status].cls}`}>{statusLabel(kind, r.status)}</span>
            </div>
            <div className="font-medium">{r.partnerName}</div>
            <div className="flex flex-wrap justify-between gap-1 text-xs text-slate-600">
              <span>{r.issueDate}{r.opening && ' · Fillestare'}</span>
              {r.dueDate && <span className={r.status === 'issued' && r.dueDate < today ? 'text-red-700' : ''}>Afati {r.dueDate}</span>}
            </div>
            <div className="border-t border-slate-100 pt-2 text-xs text-slate-600">Neto {eur(r.subtotal)} € · TVSH {eur(r.vatTotal)} €</div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-lg tabular-nums">{eur(r.total)} €</strong>
              <Paid inv={r} />
            </div>
          </Link>
        ))}
        {rows?.length === 0 && <p className="card text-sm text-slate-500">Nuk ka fatura për këtë filtër.</p>}
      </div>
      <div className="card overflow-x-auto p-0 max-md:hidden">
        <table className="table">
          <thead>
            <tr>
              <th className="w-28">Nr.</th>
              <th className="w-28">Data</th>
              <th>{PARTNER[kind]}</th>
              <th className="w-28">Afati</th>
              <th className="w-24">Statusi</th>
              <th className="w-28 num">Neto</th>
              <th className="w-24 num">TVSH</th>
              <th className="w-28 num">Totali</th>
              <th className="w-28">Pagesa</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => {
              const overdue = r.status === 'issued' && r.dueDate && r.dueDate < today;
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${r.status === 'cancelled' ? 'text-slate-400' : ''}`}>
                  <td className="tabular-nums">
                    <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${r.id}`}>{r.number ?? 'Draft'}</Link>
                  </td>
                  <td className="tabular-nums">{r.issueDate}</td>
                  <td>{r.partnerName}</td>
                  <td className={`tabular-nums ${overdue ? 'text-red-700' : ''}`}>{r.dueDate ?? '—'}</td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs ${INVOICE_STATUS[r.status].cls}`}>{statusLabel(kind, r.status)}</span>
                    {r.opening && <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600" title="Nga gjendja fillestare">Fillestare</span>}
                  </td>
                  <td className="num">{eur(r.subtotal)}</td>
                  <td className="num">{eur(r.vatTotal)}</td>
                  <td className="num font-medium">{eur(r.total)}</td>
                  <td><Paid inv={r} /></td>
                </tr>
              );
            })}
            {rows?.length === 0 && (
              <tr><td colSpan={9} className="text-center text-slate-500">Nuk ka fatura për këtë filtër.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Paid({ inv }: { inv: InvoiceSummary }) {
  if (inv.status !== 'issued') return null;
  const paid = Math.round(Number(inv.paid) * 100);
  const total = Math.round(Number(inv.total) * 100);
  if (paid >= total) return <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">Paguar</span>;
  if (paid > 0) return <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800" title={`Paguar ${eur(inv.paid)} nga ${eur(inv.total)}`}>Pjesërisht</span>;
  return <span className="text-xs text-slate-400">E papaguar</span>;
}
