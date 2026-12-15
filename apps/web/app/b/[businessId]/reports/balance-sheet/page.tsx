'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { FINANCIAL_TABS, ReportTabs } from '@/components/report-tabs';
import { StatementSection, type StatementLine } from '@/components/statement-section';
import { today } from '@/lib/report-utils';

type Balance = {
  assets: StatementLine[]; liabilities: StatementLine[]; equity: StatementLine[];
  totalAssets: string; totalLiabilities: string; totalEquity: string; totalLiabilitiesAndEquity: string; balanced: boolean;
};

export default function BalanceSheetPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const [asOf, setAsOf] = useState(today());
  const [r, setR] = useState<Balance>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<Balance>(`/businesses/${businessId}/reports/balance-sheet?asOf=${asOf}`).then(setR, (e) => setError(e.message));
  }, [businessId, asOf]);

  return (
    <div className="space-y-6">
      <ReportTabs tabs={FINANCIAL_TABS} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Bilanci</h1>
          <p className="text-sm text-slate-500">{business?.name} · gjendja më {asOf}</p>
        </div>
        <div className="flex items-end gap-3 print:hidden">
          <div>
            <label className="label" htmlFor="asOf">Më datë</label>
            <input className="input" id="asOf" type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
          </div>
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {r && (
        <>
          {!r.balanced && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
              Asetet nuk barazohen me detyrimet dhe kapitalin. Kontrollo bilancin provues.
            </p>
          )}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-6">
              <StatementSection title="Asetet" lines={r.assets} total={r.totalAssets} totalLabel="Gjithsej asetet" empty="Asnjë aset." />
            </div>
            <div className="space-y-6">
              <StatementSection title="Detyrimet" lines={r.liabilities} total={r.totalLiabilities} totalLabel="Gjithsej detyrimet" empty="Asnjë detyrim." />
              <StatementSection title="Kapitali" lines={r.equity} total={r.totalEquity} totalLabel="Gjithsej kapitali" empty="Asnjë zë kapitali." />
              <div className="card flex justify-between py-3 font-semibold">
                <span>Detyrimet + kapitali</span><span className="tabular-nums">{eur(r.totalLiabilitiesAndEquity)}</span>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-500 print:hidden">
            Fitimi i vitit llogaritet nga llogaritë e të hyrave dhe shpenzimeve (4 dhe 5), sepse mbyllja e vitit nuk bëhet ende automatikisht.
            Amortizimi i akumuluar (1690) del me minus te asetet.
          </p>
        </>
      )}
    </div>
  );
}
