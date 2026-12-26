'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type Month = { month: number; status: 'open' | 'closed'; posted: number; drafts: number };
type Year = {
  year: number; status: 'open' | 'closed'; ended: boolean; result: string;
  closedAt: string | null; closedBy: string | null; entryNumber: number | null; months: Month[];
};
type PreviewLine = { code?: string; accountCode?: string; name?: string; accountName?: string; debit: string; credit: string };
type Preview = { year: number; status: 'open' | 'closed'; lines: PreviewLine[]; result?: string; problems: string[] };

const MONTHS = ['Jan', 'Shk', 'Mar', 'Pri', 'Maj', 'Qer', 'Kor', 'Gus', 'Sht', 'Tet', 'Nën', 'Dhj'];

export default function PeriodsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canClose = business?.access?.permissions.includes('period.close') ?? false;
  const [years, setYears] = useState<Year[]>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Year[]>(`/businesses/${businessId}/years`).then(setYears, (e) => setError(e.message)), [businessId]);
  useEffect(() => { load(); }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const showPreview = (y: number) => run(async () => setPreview(await api<Preview>(`/businesses/${businessId}/years/${y}/closing`)));
  const closeYear = (y: number) => run(async () => {
    await api(`/businesses/${businessId}/years/${y}/close`, { method: 'POST' });
    setPreview(undefined);
  });
  const reopenYear = (y: number) => {
    if (!window.confirm(`Rihap vitin ${y}? Regjistrimi i mbylljes stornohet dhe të 12 muajt hapen.`)) return;
    run(() => api(`/businesses/${businessId}/years/${y}/reopen`, { method: 'POST' }));
  };
  const toggleMonth = (y: number, m: Month) =>
    run(async () => {
      if(m.status!=='closed'){
        const period=y+'-'+String(m.month).padStart(2,'0');
        const check=await api<Record<string,number>>(`/businesses/${businessId}/automation/check?month=${period}`);
        if(check.pending||check.drafts||check.unbalanced)throw new Error(
          `Kontrollo Automatizimin për ${period}. Këste pa regjistrim ${check.pending}, drafte ${check.drafts}, të pabalancuara ${check.unbalanced}.`);
        if((check.unmatched||check.inactive||check.invoices)&&!window.confirm(
          `Muaji ${period} ka ${check.unmatched} transaksione pa përputhje, ${check.invoices} fatura draft dhe ${check.inactive} regjistrime me llogari joaktive. Vazhdo mbylljen?`))return;
      }
      return api(`/businesses/${businessId}/periods/${y}/${m.month}/${m.status === 'closed' ? 'reopen' : 'close'}`, { method: 'POST' });
    });

  const lastClosed = years?.find((y) => y.status === 'closed')?.year;
  const firstOpen = years?.filter((y) => y.status === 'open').at(-1)?.year;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Periudhat dhe mbyllja e vitit</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Një muaj i mbyllur nuk pranon regjistrime (as fatura, bankë apo arkë me datë në të). Mbyllja e vitit e çon fitimin
          ose humbjen në 3200 Fitimi i mbajtur me një regjistrim më 31 dhjetor dhe mbyll të 12 muajt. Vitet mbyllen me radhë.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {years?.map((y) => {
        const closed = y.status === 'closed';
        const profit = Number(y.result) >= 0;
        return (
          <section key={y.year} className="card space-y-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="text-xl font-semibold tabular-nums">{y.year}</h2>
              <span className={`rounded px-2 py-0.5 text-xs font-medium ${closed ? 'bg-slate-800 text-white' : 'bg-green-100 text-green-800'}`}>
                {closed ? 'I mbyllur' : y.ended ? 'I hapur' : 'Viti aktual'}
              </span>
              <span className="text-sm">
                {profit ? 'Fitimi' : 'Humbja'}: <b className={`tabular-nums ${profit ? '' : 'text-red-700'}`}>{eur(Math.abs(Number(y.result)))} €</b>
              </span>
              {closed && (
                <span className="text-xs text-slate-500">
                  Mbyllur më {y.closedAt?.slice(0, 10)} nga {y.closedBy}{y.entryNumber && <> · regjistrimi nr. {y.entryNumber}</>}
                </span>
              )}
              <span className="ml-auto flex gap-2">
                <Link className="btn-secondary" href={`/b/${businessId}/reports/income?from=${y.year}-01-01&to=${y.year}-12-31`}>Pasqyra</Link>
                {canClose && closed && y.year === lastClosed && (
                  <button className="btn-secondary" disabled={busy} onClick={() => reopenYear(y.year)}>Rihap vitin</button>
                )}
                {canClose && !closed && y.ended && y.year === firstOpen && (
                  <button className="btn" disabled={busy} onClick={() => showPreview(y.year)}>Mbyll vitin {y.year}…</button>
                )}
              </span>
            </div>

            {preview?.year === y.year && preview.status === 'open' && (
              <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50/40 p-4">
                <h3 className="font-medium">Regjistrimi i mbylljes më 31.12.{y.year}</h3>
                {preview.lines.length === 0
                  ? <p className="text-sm text-slate-600">Nuk ka të hyra apo shpenzime: mbyllen vetëm muajt.</p>
                  : (
                    <table className="table bg-white text-sm">
                      <thead><tr><th>Llogaria</th><th className="num w-32">Debi</th><th className="num w-32">Kredi</th></tr></thead>
                      <tbody>
                        {preview.lines.map((l, i) => (
                          <tr key={i}>
                            <td><span className="tabular-nums text-slate-500">{l.code}</span> {l.name}</td>
                            <td className="num">{Number(l.debit) ? eur(l.debit) : ''}</td>
                            <td className="num">{Number(l.credit) ? eur(l.credit) : ''}</td>
                          </tr>
                        ))}
                        {Number(preview.result) !== 0 && (
                          <tr className="font-medium">
                            <td><span className="tabular-nums text-slate-500">3200</span> Fitimi i mbajtur ({Number(preview.result) > 0 ? 'fitimi' : 'humbja'})</td>
                            <td className="num">{Number(preview.result) < 0 ? eur(-Number(preview.result)) : ''}</td>
                            <td className="num">{Number(preview.result) > 0 ? eur(preview.result!) : ''}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                {preview.problems.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-red-700">{preview.problems.map((p) => <li key={p}>{p}</li>)}</ul>
                )}
                <div className="flex gap-2">
                  <button className="btn" disabled={busy || preview.problems.length > 0} onClick={() => closeYear(y.year)}>Konfirmo mbylljen</button>
                  <button className="btn-secondary" onClick={() => setPreview(undefined)}>Anulo</button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-6 gap-2 md:grid-cols-12">
              {y.months.map((m) => {
                const shut = m.status === 'closed';
                const clickable = canClose && !closed && !busy;
                return (
                  <button
                    key={m.month}
                    disabled={!clickable}
                    title={clickable ? (shut ? 'Rihap muajin' : 'Mbyll muajin') : undefined}
                    onClick={() => toggleMonth(y.year, m)}
                    className={`rounded-md border px-2 py-2 text-center text-xs ${shut ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-200 bg-white'} ${clickable ? 'hover:ring-2 hover:ring-blue-200' : 'cursor-default'}`}
                  >
                    <div className="font-medium">{MONTHS[m.month - 1]} {shut && '🔒'}</div>
                    <div className={shut ? 'text-slate-300' : 'text-slate-500'}>{m.posted} regj.</div>
                    {m.drafts > 0 && <div className={shut ? 'text-amber-300' : 'text-amber-700'}>{m.drafts} draft</div>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {canClose && <p className="text-xs text-slate-500">Kliko një muaj për ta mbyllur ose rihapur. Rihapet vetëm viti i fundit i mbyllur.</p>}
    </div>
  );
}
