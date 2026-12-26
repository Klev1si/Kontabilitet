'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { Details } from '../details';
import { DeclarationBox } from '@/components/declaration-box';
import { monthEnd, period, type PayrollRun } from '@/lib/payroll';

export default function PayrollRunPage() {
  const { businessId, runId } = useParams<{ businessId: string; runId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('payroll.manage') ?? false;
  const [run, setRun] = useState<PayrollRun>();
  const [view, setView] = useState<'sheet' | 'slips'>('sheet');
  const [error, setError] = useState<string>();

  const load = useCallback(() => api<PayrollRun>(`/businesses/${businessId}/payroll/runs/${runId}`).then(setRun, (e) => setError(e.message)), [businessId, runId]);
  useEffect(() => { load(); }, [load]);

  async function cancel() {
    if (!run) return;
    const date = prompt(`Anulo listëpagesën e ${period(run.year, run.month)}? Regjistrimi stornohet. Data e stornos (nëse muaji është mbyllur, jep një datë të hapur):`, monthEnd(run.year, run.month));
    if (!date) return;
    setError(undefined);
    try {
      setRun(await api<PayrollRun>(`/businesses/${businessId}/payroll/runs/${runId}/cancel`, { method: 'POST', json: { date } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!run) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const title = `Listëpagesa · ${period(run.year, run.month)}`;
  const posted = run.status === 'posted';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/payroll`}>← Pagat</Link>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-md border border-slate-300 p-0.5">
            {([['sheet', 'Listëpagesa'], ['slips', 'Fletëpagesat']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setView(k)} className={`rounded px-3 py-1 text-sm ${view === k ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>{label}</button>
            ))}
          </div>
          {posted && canManage && <a className="btn-secondary" href={`/api/businesses/${businessId}/hr/bank/${runId}`}>Banka CSV</a>}
          {posted && <a className="btn-secondary" href={`/api/businesses/${businessId}/payroll/runs/${runId}/declaration.csv`}>Deklarata CSV</a>}
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
          {posted && canManage && <button className="btn-secondary text-red-700!" onClick={cancel}>Anulo</button>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}
      {posted && (
        <div className="print:hidden">
          <DeclarationBox businessId={businessId} kind="payroll" year={run.year} month={run.month} />
        </div>
      )}
      {!posted && <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700 print:hidden">Kjo listëpagesë është anuluar më {run.cancelledAt?.slice(0, 10)} (storno në librin kryesor).</p>}

      {view === 'sheet' && (
        <>
          <header>
            <p className="text-sm text-slate-600">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</p>
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-sm text-slate-600">Paguar më {run.payDate} · regjistruar më {monthEnd(run.year, run.month)} · rregullat nga {run.rulesFrom}</p>
          </header>

          {posted && (
            <div className="grid gap-4 sm:grid-cols-4 print:hidden">
              {[
                ['Për transferim', run.payable.net, '2300'],
                ['Tatimi në paga te ATK', run.payable.tax, '2310'],
                ['Kontributet te Trusti', run.payable.pension, '2320'],
                ['Kosto e punëdhënësit', run.employerCost, '5200 + 5210'],
              ].map(([label, v, code]) => (
                <div key={label} className="card p-4">
                  <div className="text-sm text-slate-500">{label}</div>
                  <div className="text-xl font-semibold tabular-nums">{eur(v)} €</div>
                  <div className="text-xs text-slate-500">{code}{label !== 'Kosto e punëdhënësit' && label !== 'Neto për punonjësit' ? ` · afati ${run.due}` : ''}</div>
                </div>
              ))}
            </div>
          )}

          <div className="card overflow-x-auto p-0 print:border-0 print:shadow-none">
            <table className="table min-w-[980px] print:min-w-0 print:text-xs">
              <thead>
                <tr><th className="w-8">Nr.</th><th>Punonjësi</th><th className="w-28">Nr. personal</th><th className="num">Bruto</th><th className="num">Pensioni</th><th className="num">E tatueshme</th><th className="num">Tatimi</th><th className="num">Neto</th><th className="num">Punëdhënësi</th><th>IBAN</th></tr>
              </thead>
              <tbody>
                {run.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.lineNo}</td>
                    <td><div className="whitespace-nowrap">{l.employeeName}</div><Details line={l}/><div className="text-xs text-slate-500">{[l.position, l.primaryEmployer ? null : 'sekondar'].filter(Boolean).join(' · ')}</div></td>
                    <td className="tabular-nums">{l.personalNo}</td>
                    <td className="num">{eur(l.gross)}</td><td className="num">{eur(l.pensionEmployee)}</td><td className="num">{eur(l.taxable)}</td>
                    <td className="num">{eur(l.tax)}</td><td className="num font-medium">{eur(l.net)}</td><td className="num">{eur(l.pensionEmployer)}</td>
                    <td className="text-xs tabular-nums">{l.iban ?? '—'}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-300 font-semibold">
                  <td /><td>Gjithsej ({run.employeeCount})</td><td />
                  <td className="num">{eur(run.gross)}</td><td className="num">{eur(run.pensionEmployee)}</td><td className="num">{eur(Number(run.gross) - Number(run.pensionEmployee))}</td>
                  <td className="num">{eur(run.tax)}</td><td className="num">{eur(run.net)}</td><td className="num">{eur(run.pensionEmployer)}</td><td />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="hidden grid-cols-2 gap-16 pt-12 text-sm print:grid">
            <div className="border-t border-slate-400 pt-1">Përgatiti</div>
            <div className="border-t border-slate-400 pt-1">Miratoi</div>
          </div>
        </>
      )}

      {view === 'slips' && (
        <div className="grid gap-4 md:grid-cols-2 print:block">
          {run.lines.map((l) => (
            <article key={l.id} className="card space-y-2 text-sm print:mb-6 print:break-inside-avoid print:border print:border-slate-400 print:shadow-none">
              <div className="flex justify-between">
                <div>
                  <div className="text-xs text-slate-500">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</div>
                  <h2 className="font-semibold">Fletëpagesa · {period(run.year, run.month)}</h2>
                </div>
                <div className="text-right text-xs text-slate-500">Paguar më<br />{run.payDate}</div>
              </div>
              <div>{l.employeeName} · {l.personalNo}<Details line={l}/>{l.position && ` · ${l.position}`}</div>
              <table className="w-full">
                <tbody className="[&_td]:py-0.5">
                  <tr><td>Paga bruto</td><td className="text-right tabular-nums">{eur(l.gross)}</td></tr>
                  <tr><td>− Kontributi pensional</td><td className="text-right tabular-nums">{eur(l.pensionEmployee)}</td></tr>
                  <tr className="text-slate-500"><td>= Paga e tatueshme</td><td className="text-right tabular-nums">{eur(l.taxable)}</td></tr>
                  <tr><td>− Tatimi në paga{l.primaryEmployer ? '' : ' (10%, punëdhënës sekondar)'}</td><td className="text-right tabular-nums">{eur(l.tax)}</td></tr>
                  <tr className="border-t border-slate-300 font-semibold"><td>Paga neto</td><td className="text-right tabular-nums">{eur(l.net)} €</td></tr>
                  <tr className="text-xs text-slate-500"><td>Kontributi i punëdhënësit (nuk zbritet nga paga)</td><td className="text-right tabular-nums">{eur(l.pensionEmployer)}</td></tr>
                </tbody>
              </table>
              {l.iban && <div className="text-xs text-slate-500">Paguhet në {l.iban}</div>}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
