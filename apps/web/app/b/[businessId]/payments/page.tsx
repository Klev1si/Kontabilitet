'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur, type PaymentKind, type PaymentSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

export default function PaymentsPage() {
  return (
    <Suspense>
      <PaymentList />
    </Suspense>
  );
}

function PaymentList() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const kind: PaymentKind = useSearchParams().get('kind') === 'disbursement' ? 'disbursement' : 'receipt';
  const business = useBusiness();
  const canCreate = business?.access?.permissions.includes('payments.create') ?? false;
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [rows, setRows] = useState<PaymentSummary[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<PaymentSummary[]>(`/businesses/${businessId}/payments?kind=${kind}&from=${from}&to=${to}`).then(setRows, (e) => setError(e.message));
  }, [businessId, kind, from, to]);

  const total = rows.filter((r) => r.status === 'posted').reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0) / 100;
  const tab = (k: PaymentKind, label: string) => (
    <Link href={`/b/${businessId}/payments?kind=${k}`} className={`rounded-md px-3 py-1.5 text-sm ${kind === k ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
      {label}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold">Pagesat</h1>
          <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
            {tab('receipt', 'Arkëtimet')}
            {tab('disbursement', 'Pagesat te furnitorët')}
          </div>
        </div>
        <div className="flex items-end gap-3">
          <div>
            <label className="label" htmlFor="from">Nga</label>
            <input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="to">Deri</label>
            <input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          {canCreate && (
            <Link className="btn" href={`/b/${businessId}/payments/new?kind=${kind}`}>{kind === 'receipt' ? 'Arkëtim i ri' : 'Pagesë e re'}</Link>
          )}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-28">Data</th><th>{kind === 'receipt' ? 'Klienti' : 'Furnitori'}</th><th className="w-40">Arka / banka</th>
              <th className="w-32">Referenca</th><th className="num w-28">Shuma</th><th className="num w-28">Pa lidhur</th><th className="w-24">Statusi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`cursor-pointer hover:bg-slate-50 ${r.status === 'cancelled' ? 'text-slate-400' : ''}`} onClick={() => router.push(`/b/${businessId}/payments/${r.id}`)}>
                <td className="tabular-nums">{r.date}</td>
                <td>{r.partnerName}</td>
                <td>{r.moneyAccountCode} · {r.moneyAccountName}</td>
                <td>{r.reference ?? ''}</td>
                <td className="num font-medium">{eur(r.amount)}</td>
                <td className={`num ${Number(r.unallocated) > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{r.status === 'posted' ? eur(r.unallocated) : ''}</td>
                <td>
                  <span className={`rounded px-2 py-0.5 text-xs ${r.status === 'posted' ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-600 line-through'}`}>
                    {r.status === 'posted' ? 'Postuar' : 'Anuluar'}
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka pagesa në këtë periudhë.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={4} className="px-3 py-2 text-sm text-slate-500">Totali (pa të anuluarat)</td>
                <td className="num px-3 py-2">{eur(total)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
