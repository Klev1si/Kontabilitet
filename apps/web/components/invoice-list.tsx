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
    return { count: issued.length, subtotal: sum('subtotal'), vat: sum('vatTotal'), total: sum('total') };
  }, [rows]);

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{TITLE[kind]}</h1>
        {can('invoices.create') && (
          <Link className="btn" href={`/b/${businessId}/invoices/new?kind=${kind}`}>{NEW_LABEL[kind]}</Link>
        )}
      </div>

      <div className="card flex flex-wrap items-end gap-3 py-4">
        <div className="w-40">
          <label className="label" htmlFor="status">Statusi</label>
          <select id="status" className="input" value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')}>
            <option value="">Të gjitha</option>
            <option value="draft">Draft</option>
            <option value="issued">{kind === 'sales' ? 'Lëshuar' : 'Regjistruar'}</option>
            <option value="cancelled">Anuluar</option>
          </select>
        </div>
        <div className="w-44">
          <label className="label" htmlFor="from">Nga data</label>
          <input id="from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-44">
          <label className="label" htmlFor="to">Deri më</label>
          <input id="to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <p className="ml-auto text-sm text-slate-500">
          {kind === 'sales' ? 'Të lëshuara' : 'Të regjistruara'}: <span className="font-medium text-slate-800">{totals.count}</span> · Neto {eur(totals.subtotal)} · TVSH {eur(totals.vat)} ·{' '}
          <span className="font-medium text-slate-800">Totali {eur(totals.total)} €</span>
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="card overflow-x-auto p-0">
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
                  </td>
                  <td className="num">{eur(r.subtotal)}</td>
                  <td className="num">{eur(r.vatTotal)}</td>
                  <td className="num font-medium">{eur(r.total)}</td>
                </tr>
              );
            })}
            {rows?.length === 0 && (
              <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka fatura për këtë filtër.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
