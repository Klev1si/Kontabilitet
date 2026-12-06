'use client';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { dmy, today, type BalanceSheet, type ReportGroup } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';
import { GroupRows } from '../groups';

function Sheet() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ date: today() });
  const [r, setR] = useState<BalanceSheet>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<BalanceSheet>(`/businesses/${businessId}/reports/balance-sheet?date=${q.date}`).then(setR, (e) => setError(e.message));
  }, [businessId, q.date]);

  const from = `${q.date.slice(0, 4)}-01-01`;
  const side = (title: string, groups: ReportGroup[], total: string) => (
    <div className="card p-0">
      <table className="table">
        <thead><tr><th>{title}</th><th className="num w-36">Shuma</th></tr></thead>
        <tbody>
          {groups.filter((g) => g.lines.length > 0).map((g) => <GroupRows key={g.key} group={g} from={from} to={q.date} />)}
          <tr className="text-base font-semibold">
            <td className="border-t-2 border-slate-800">Gjithsej {title.toLowerCase()}</td>
            <td className="num border-t-2 border-slate-800">{eur(total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <ReportShell title="Bilanci i gjendjes" exportPath={`balance-sheet?date=${q.date}`} period={`Më ${dmy(q.date)}`} controls={<DateField id="date" label="Në datën" value={q.date} onChange={(date) => setQ({ date })} />}>
      <ErrorBox error={error} />
      {r && !r.balanced && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          Asetet ({eur(r.totalAssets)}) nuk barazohen me detyrimet dhe kapitalin ({eur(r.totalLiabilitiesAndEquity)}). Kontrollo bilancin provues.
        </p>
      )}
      {r && (
        <div className="grid gap-6 lg:grid-cols-2 print:grid-cols-2">
          {side('Asetet', r.assets, r.totalAssets)}
          {side('Detyrimet dhe kapitali', [...r.liabilities, ...r.equity], r.totalLiabilitiesAndEquity)}
        </div>
      )}
      <p className="text-xs text-slate-500 print:hidden">
        Rezultati i vitit, dhe i viteve të kaluara që nuk janë mbyllur te Periudhat, llogaritet nga llogaritë e të hyrave dhe shpenzimeve; pas mbylljes kalon në 3200. Kliko një llogari për kartelën e saj nga fillimi i vitit.
      </p>
    </ReportShell>
  );
}

export default function BalanceSheetPage() {
  return <Suspense><Sheet /></Suspense>;
}
