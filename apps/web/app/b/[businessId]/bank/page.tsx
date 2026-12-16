'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, type BankStatementSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const FORMAT: Record<string, string> = { csv: 'CSV', xlsx: 'Excel', mt940: 'MT940' };

export default function BankPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const canCreate = business?.access?.permissions.includes('payments.create') ?? false;
  const [rows, setRows] = useState<BankStatementSummary[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<BankStatementSummary[]>(`/businesses/${businessId}/bank/statements`).then(setRows, (e) => setError(e.message));
  }, [businessId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Ekstraktet bankare</h1>
          <p className="text-sm text-slate-500">Ngarko ekstraktin nga e-banking; lëvizjet lidhen me faturat dhe pagesat, ti vetëm konfirmon.</p>
        </div>
        {canCreate && <Link className="btn" href={`/b/${businessId}/bank/import`}>Ngarko ekstrakt</Link>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-48">Periudha</th><th>Skedari</th><th className="w-44">Llogaria</th>
              <th className="num w-28">Bilanci në fund</th><th className="w-48">Barazimi</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => {
              const total = r.open + r.reconciled + r.ignored;
              const pct = total ? Math.round(((r.reconciled + r.ignored) / total) * 100) : 0;
              return (
                <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/b/${businessId}/bank/${r.id}`)}>
                  <td className="tabular-nums">{r.dateFrom} – {r.dateTo}</td>
                  <td>
                    {r.fileName} <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{FORMAT[r.format] ?? r.format}</span>
                  </td>
                  <td>{r.moneyAccountCode} · {r.moneyAccountName}</td>
                  <td className="num">{r.closingBalance === null ? '—' : eur(r.closingBalance)}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-20 overflow-hidden rounded bg-slate-200">
                        <div className={`h-2 ${pct === 100 ? 'bg-green-600' : 'bg-blue-600'}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className={`text-xs ${r.open ? 'text-amber-700' : 'text-green-700'}`}>
                        {r.open ? `${r.open} të hapura nga ${total}` : `Të gjitha ${total} të barazuara`}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows?.length === 0 && (
              <tr><td colSpan={5} className="text-center text-slate-500">Nuk ka ekstrakte. Shkarko ekstraktin nga e-banking (Excel, CSV ose MT940) dhe ngarkoje këtu.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
