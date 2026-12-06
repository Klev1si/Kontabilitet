'use client';

import Link from 'next/link';
import { ExportButtons } from '@/components/export-buttons';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';

type TB = {
  lines: { id: string; code: string; name: string; debit: string; credit: string; balanceDebit: string; balanceCredit: string }[];
  totalDebit: string;
  totalCredit: string;
};

export default function TrialBalancePage() {
  const { businessId } = useParams<{ businessId: string }>();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [tb, setTb] = useState<TB>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<TB>(`/businesses/${businessId}/reports/trial-balance?from=${from}&to=${to}`).then(setTb, (e) => setError(e.message));
  }, [businessId, from, to]);

  return (
    <div className="space-y-6">
      <Link className="text-sm text-slate-600 hover:underline print:hidden" href={`/b/${businessId}/reports`}>← Raportet</Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Bilanci provues</h1>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="from">Nga</label>
            <input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="to">Deri</label>
            <input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <ExportButtons path={`trial-balance?from=${from}&to=${to}`} />
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-24">Kodi</th><th>Llogaria</th>
              <th className="num">Debi</th><th className="num">Kredi</th>
              <th className="num">Saldo debi</th><th className="num">Saldo kredi</th>
            </tr>
          </thead>
          <tbody>
            {tb?.lines.map((l) => (
              <tr key={l.id}>
                <td className="tabular-nums">{l.code}</td><td><Link className="hover:underline" href={`/b/${businessId}/reports/ledger?account=${l.id}&from=${from}&to=${to}`}>{l.name}</Link></td>
                <td className="num">{eur(l.debit)}</td><td className="num">{eur(l.credit)}</td>
                <td className="num">{eur(l.balanceDebit)}</td><td className="num">{eur(l.balanceCredit)}</td>
              </tr>
            ))}
            {tb && tb.lines.length === 0 && (
              <tr><td colSpan={6} className="text-center text-slate-500">Nuk ka regjistrime të postuara në këtë periudhë.</td></tr>
            )}
          </tbody>
          {tb && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={2} className="px-3 py-2">Gjithsej</td>
                <td className="num px-3 py-2">{eur(tb.totalDebit)}</td>
                <td className="num px-3 py-2">{eur(tb.totalCredit)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
