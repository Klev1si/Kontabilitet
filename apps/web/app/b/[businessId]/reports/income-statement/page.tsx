'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { FINANCIAL_TABS, ReportTabs } from '@/components/report-tabs';
import { StatementSection, type StatementLine } from '@/components/statement-section';
import { today } from '@/lib/report-utils';

type Income = {
  revenue: StatementLine[]; expenses: StatementLine[];
  totalRevenue: string; totalExpenses: string; netResult: string;
};

export default function IncomeStatementPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(today());
  const [r, setR] = useState<Income>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<Income>(`/businesses/${businessId}/reports/income-statement?from=${from}&to=${to}`).then(setR, (e) => setError(e.message));
  }, [businessId, from, to]);

  const profit = r ? Number(r.netResult) >= 0 : true;

  return (
    <div className="space-y-6">
      <ReportTabs tabs={FINANCIAL_TABS} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Pasqyra e të ardhurave</h1>
          <p className="text-sm text-slate-500">{business?.name} · {from} – {to} · nga regjistrimet e postuara</p>
        </div>
        <div className="flex items-end gap-3 print:hidden">
          <div>
            <label className="label" htmlFor="from">Nga</label>
            <input className="input" id="from" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="to">Deri</label>
            <input className="input" id="to" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </div>
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {r && (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <StatementSection title="Të hyrat" lines={r.revenue} total={r.totalRevenue} totalLabel="Gjithsej të hyrat" empty="Asnjë e hyrë në këtë periudhë." />
            <StatementSection title="Shpenzimet" lines={r.expenses} total={r.totalExpenses} totalLabel="Gjithsej shpenzimet" empty="Asnjë shpenzim në këtë periudhë." />
          </div>
          <div className="card grid gap-2 text-sm sm:max-w-md">
            <div className="flex justify-between"><span>Të hyrat</span><span className="tabular-nums">{eur(r.totalRevenue)}</span></div>
            <div className="flex justify-between"><span>Shpenzimet</span><span className="tabular-nums">− {eur(r.totalExpenses)}</span></div>
            <div className={`flex justify-between border-t border-slate-200 pt-2 text-base font-semibold ${profit ? 'text-green-700' : 'text-red-700'}`}>
              <span>{profit ? 'Fitimi para tatimit' : 'Humbja'}</span>
              <span className="tabular-nums">{eur(Math.abs(Number(r.netResult)))} €</span>
            </div>
            <p className="text-xs text-slate-500">Tatimi në fitim nuk është zbritur. Llogaritë grupohen sipas planit kontabël.</p>
          </div>
        </>
      )}
    </div>
  );
}
