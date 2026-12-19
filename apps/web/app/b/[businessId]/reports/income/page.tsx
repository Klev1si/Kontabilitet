'use client';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { dmy, today, yearStart, type IncomeStatement } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';
import { GroupRows } from '../groups';

function Income() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ from: yearStart(), to: today(), compare: '1' });
  const [r, setR] = useState<IncomeStatement>();
  const [error, setError] = useState<string>();
  const compare = q.compare === '1';

  useEffect(() => {
    setError(undefined);
    api<IncomeStatement>(`/businesses/${businessId}/reports/income-statement?from=${q.from}&to=${q.to}&compare=${compare ? 1 : 0}`)
      .then(setR, (e) => setError(e.message));
  }, [businessId, q.from, q.to, compare]);

  const [revenue, cogs, expenses] = r?.groups ?? [];
  const resultRow = (label: string, v: string, prev: string | undefined, strong?: boolean) => (
    <tr className={strong ? 'text-base font-semibold' : 'font-medium'}>
      <td className={strong ? 'border-t-2 border-slate-800' : ''}>{label}</td>
      <td className={`num ${strong ? 'border-t-2 border-slate-800' : ''} ${Number(v) < 0 ? 'text-red-700' : ''}`}>{eur(v)}</td>
      {compare && <td className={`num text-slate-500 ${strong ? 'border-t-2 border-slate-800' : ''}`}>{eur(prev ?? 0)}</td>}
    </tr>
  );

  return (
    <ReportShell
      title="Pasqyra e të ardhurave"
      exportPath={`income-statement?from=${q.from}&to=${q.to}&compare=${compare ? 1 : 0}`}
      period={`Periudha ${dmy(q.from)} – ${dmy(q.to)}`}
      controls={<>
        <DateField id="from" label="Nga" value={q.from} onChange={(from) => setQ({ from })} />
        <DateField id="to" label="Deri" value={q.to} onChange={(to) => setQ({ to })} />
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={compare} onChange={(e) => setQ({ compare: e.target.checked ? '1' : '0' })} /> Krahaso me vitin e kaluar
        </label>
      </>}
    >
      <ErrorBox error={error} />
      {r && (
        <div className="card p-0">
          <table className="table">
            <thead>
              <tr>
                <th>Llogaria</th>
                <th className="num w-40">{dmy(r.from)} – {dmy(r.to)}</th>
                {compare && r.previousFrom && <th className="num w-40">{dmy(r.previousFrom)} – {dmy(r.previousTo!)}</th>}
              </tr>
            </thead>
            <tbody>
              <GroupRows group={revenue} from={r.from} to={r.to} compare={compare} />
              {cogs.lines.length > 0 && <>
                <GroupRows group={cogs} from={r.from} to={r.to} compare={compare} />
                {resultRow('Fitimi bruto', r.grossProfit, r.previousGrossProfit)}
              </>}
              <GroupRows group={expenses} from={r.from} to={r.to} compare={compare} />
              {resultRow(Number(r.netResult) < 0 ? 'Humbja para tatimit' : 'Fitimi para tatimit', r.netResult, r.previousNetResult, true)}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500 print:hidden">Vetëm regjistrimet e postuara. Tatimi në fitim nuk llogaritet këtu. Kliko një llogari për kartelën e saj.</p>
    </ReportShell>
  );
}

export default function IncomePage() {
  return <Suspense><Income /></Suspense>;
}
