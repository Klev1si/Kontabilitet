'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, eur, FISCAL_STATUS, INVOICE_STATUS, type InvoiceKind, type InvoiceSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

export default function InvoicesPage() {
  return (
    <Suspense>
      <InvoiceList />
    </Suspense>
  );
}

function InvoiceList() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const kind: InvoiceKind = search.get('kind') === 'purchase' ? 'purchase' : 'sale';
  const business = useBusiness();
  const canCreate = business?.access?.permissions.includes('invoices.create') ?? false;
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [rows, setRows] = useState<InvoiceSummary[]>([]);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    const q = onlyOpen ? `kind=${kind}&open=true` : `kind=${kind}&from=${from}&to=${to}`;
    api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?${q}`).then(setRows, (e) => setError(e.message));
  }, [businessId, kind, from, to, onlyOpen]);

  const totals = useMemo(() => {
    // Faturat kreditore zbriten nga totalet.
    const issued = rows.filter((r) => r.status === 'issued');
    const sum = (k: 'netTotal' | 'vatTotal' | 'grossTotal' | 'balance') =>
      issued.reduce((s, r) => s + (r.isCreditNote && k !== 'balance' ? -1 : 1) * Math.round(Number(r[k]) * 100), 0) / 100;
    return { net: sum('netTotal'), vat: sum('vatTotal'), gross: sum('grossTotal'), balance: sum('balance') };
  }, [rows]);

  const tab = (k: InvoiceKind, label: string) => (
    <Link
      href={`/b/${businessId}/invoices?kind=${k}`}
      className={`rounded-md px-3 py-1.5 text-sm ${kind === k ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold">Faturat</h1>
          <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
            {tab('sale', 'Shitjet')}
            {tab('purchase', 'Blerjet')}
          </div>
        </div>
        <div className="flex items-end gap-3">
          <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Vetëm të papaguarat
          </label>
          <div>
            <label className="label" htmlFor="from">Nga</label>
            <input className="input" id="from" type="date" value={from} disabled={onlyOpen} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="to">Deri</label>
            <input className="input" id="to" type="date" value={to} disabled={onlyOpen} onChange={(e) => setTo(e.target.value)} />
          </div>
          {canCreate && (
            <Link className="btn" href={`/b/${businessId}/invoices/new?kind=${kind}`}>
              {kind === 'sale' ? 'Faturë shitjeje' : 'Faturë blerjeje'}
            </Link>
          )}
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-28">Nr.</th><th className="w-28">Data</th>
              <th>{kind === 'sale' ? 'Klienti' : 'Furnitori'}</th>
              <th className="num w-28">Neto</th><th className="num w-28">TVSH</th><th className="num w-32">Totali</th><th className="num w-28">Mbetja</th>
              <th className="w-24">Statusi</th>{kind === 'sale' && <th className="w-28">Fiskalizimi</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/b/${businessId}/invoices/${r.id}`)}>
                <td className="tabular-nums font-medium">
                  <Link href={`/b/${businessId}/invoices/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.number ?? '—'}</Link>
                  {r.isCreditNote && <span className="ml-1 rounded bg-purple-100 px-1 text-xs text-purple-800">kreditore</span>}
                </td>
                <td className="tabular-nums">{r.issueDate}</td>
                <td>{r.partnerName}</td>
                <td className="num">{r.isCreditNote ? '− ' : ''}{eur(r.netTotal)}</td>
                <td className="num">{r.isCreditNote ? '− ' : ''}{eur(r.vatTotal)}</td>
                <td className="num font-medium">{r.isCreditNote ? '− ' : ''}{eur(r.grossTotal)}</td>
                <td className={`num ${Number(r.balance) > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{r.status === 'issued' && !r.isCreditNote ? eur(r.balance) : ''}</td>
                <td><span className={`rounded px-2 py-0.5 text-xs ${INVOICE_STATUS[r.status].cls}`}>{INVOICE_STATUS[r.status].label}</span></td>
                {kind === 'sale' && (
                  <td><span className={`rounded px-2 py-0.5 text-xs ${FISCAL_STATUS[r.fiscalStatus].cls}`}>{FISCAL_STATUS[r.fiscalStatus].label}</span></td>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={9} className="text-center text-slate-500">{onlyOpen ? 'Nuk ka fatura të papaguara.' : 'Nuk ka fatura në këtë periudhë.'}</td></tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={3} className="px-3 py-2 text-sm text-slate-500">Totali i faturave të lëshuara (kreditoret zbriten)</td>
                <td className="num px-3 py-2">{eur(totals.net)}</td>
                <td className="num px-3 py-2">{eur(totals.vat)}</td>
                <td className="num px-3 py-2">{eur(totals.gross)}</td>
                <td className="num px-3 py-2 text-amber-700">{eur(totals.balance)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
