'use client';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { dmy, today, yearStart } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';

type Equity = {
  from: string; to: string;
  columns: { id: string; code: string; name: string }[];
  rows: { label: string; cells: Record<string, string>; unclosed: string; total: string; style?: 'total' }[];
};

function EquityReport() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ from: yearStart(), to: today() });
  const [r, setR] = useState<Equity>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<Equity>(`/businesses/${businessId}/reports/equity-changes?from=${q.from}&to=${q.to}`).then(setR, (e) => setError(e.message));
  }, [businessId, q.from, q.to]);

  const label = (s: string) => s.replace(/\d{4}-\d{2}-\d{2}/, (d) => dmy(d));
  return (
    <ReportShell
      title="Ndryshimet në kapital"
      exportPath={`equity-changes?from=${q.from}&to=${q.to}`}
      period={`${dmy(q.from)} – ${dmy(q.to)}`}
      controls={<>
        <DateField id="from" label="Nga" value={q.from} onChange={(from) => setQ({ from })} />
        <DateField id="to" label="Deri" value={q.to} onChange={(to) => setQ({ to })} />
      </>}
    >
      <ErrorBox error={error} />
      {r && (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th />
                {r.columns.map((c) => <th key={c.id} className="num">{c.code} {c.name}</th>)}
                <th className="num">Rezultati i pambyllur</th>
                <th className="num">Gjithsej</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row) => (
                <tr key={row.label} className={row.style === 'total' ? 'bg-slate-50 font-semibold' : ''}>
                  <td>{label(row.label)}</td>
                  {r.columns.map((c) => <td key={c.id} className="num">{eur(row.cells[c.id])}</td>)}
                  <td className="num">{eur(row.unclosed)}</td>
                  <td className="num font-medium">{eur(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500 print:hidden">
        "Rezultati i pambyllur" është fitimi ose humbja që ende s'është bartur me mbylljen e vitit. Gjendja në fund është e njëjtë me kapitalin në bilancin e gjendjes.
      </p>
    </ReportShell>
  );
}

export default function EquityPage() {
  return <Suspense><EquityReport /></Suspense>;
}
