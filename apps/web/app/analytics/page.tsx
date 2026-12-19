'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { TopBar } from '@/components/top-bar';
import { api, eur, type Me } from '@/lib/api';
import type { OfficeAnalytics } from '@/lib/analytics';
import { fmtDate } from '@/lib/dashboard';

type Key = 'name' | 'revenue' | 'revenueChange' | 'result' | 'margin' | 'cash' | 'receivablesOverdue';

/** Krahasimi i bizneseve të zyrës: viti deri sot ndaj të njëjtës periudhë një vit më parë. */
export default function OfficeAnalyticsPage() {
  const [me, setMe] = useState<Me>();
  const [data, setData] = useState<OfficeAnalytics>();
  const [error, setError] = useState<string>();
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'revenue', desc: true });
  useEffect(() => {
    api<Me>('/auth/me').then(setMe, () => undefined);
    api<OfficeAnalytics>('/analytics').then(setData, (e) => setError(e.message));
  }, []);
  const rows = [...(data?.businesses ?? [])].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    const c = sort.key === 'name' ? String(x).localeCompare(String(y)) : Number(x ?? -Infinity) - Number(y ?? -Infinity);
    return sort.desc ? -c : c;
  });
  const th = (key: Key, label: string, num = true) => (
    <th className={num ? 'num' : ''}>
      <button className="hover:underline" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))}>
        {label}{sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );
  return (
    <>
      <TopBar me={me} title="Analitika" />
      <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
        <div>
          <h1 className="text-2xl font-semibold">Analitika e bizneseve</h1>
          <p className="text-sm text-slate-600">
            {data ? `${fmtDate(data.period.from)} – ${fmtDate(data.period.to)}, krahasuar me të njëjtën periudhë një vit më parë.` : 'Duke llogaritur…'} Vetëm bizneset ku shihni raportet.
          </p>
        </div>
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {data && (
          <div className="card overflow-x-auto p-0">
            <table className="table text-sm">
              <thead><tr>{th('name', 'Biznesi', false)}{th('revenue', 'Të hyrat')}{th('revenueChange', 'Ndryshimi')}{th('result', 'Rezultati')}{th('margin', 'Marzhi')}{th('cash', 'Paraja')}{th('receivablesOverdue', 'Borxhe me afat të kaluar')}</tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td><Link className="text-blue-700 hover:underline" href={`/b/${b.id}/analytics`}>{b.name}</Link></td>
                    <td className="num">{eur(b.revenue)}</td>
                    <td className="num">{b.revenueChange === null ? '—' : <span className={b.revenueChange < 0 ? 'text-red-700' : 'text-emerald-700'}>{b.revenueChange > 0 ? '▲' : b.revenueChange < 0 ? '▼' : '■'} {Math.abs(b.revenueChange)}%</span>}</td>
                    <td className={`num ${Number(b.result) < 0 ? 'text-red-700' : ''}`}>{eur(b.result)}</td>
                    <td className="num">{b.margin === null ? '—' : `${b.margin}%`}</td>
                    <td className={`num ${Number(b.cash) < 0 ? 'text-red-700' : ''}`}>{eur(b.cash)}</td>
                    <td className="num">{Number(b.receivablesOverdue) > 0 ? eur(b.receivablesOverdue) : '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-medium"><td>Gjithsej</td><td className="num">{eur(data.totals.revenue)}</td><td /><td className="num">{eur(data.totals.result)}</td><td /><td className="num">{eur(data.totals.cash)}</td><td className="num">{eur(data.totals.receivablesOverdue)}</td></tr></tfoot>
            </table>
          </div>
        )}
      </main>
    </>
  );
}
