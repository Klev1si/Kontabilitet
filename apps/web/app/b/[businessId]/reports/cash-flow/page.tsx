'use client';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { dmy, today, yearStart } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';

type Line = { accountId: string | null; code: string; name: string; amount: string };
type CashFlow = {
  from: string; to: string; netResult: string; netChange: string; openingCash: string; closingCash: string; reconciled: boolean;
  groups: { key: string; label: string; lines: Line[]; total: string }[];
};

function CashFlowReport() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ from: yearStart(), to: today() });
  const [r, setR] = useState<CashFlow>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<CashFlow>(`/businesses/${businessId}/reports/cash-flow?from=${q.from}&to=${q.to}`).then(setR, (e) => setError(e.message));
  }, [businessId, q.from, q.to]);

  const amount = (v: string, strong = false) => <td className={`num ${strong ? 'font-semibold' : ''} ${Number(v) < 0 ? 'text-red-700' : ''}`}>{eur(v)}</td>;
  return (
    <ReportShell
      title="Rrjedha e parasë"
      exportPath={`cash-flow?from=${q.from}&to=${q.to}`}
      period={`Metoda indirekte · ${dmy(q.from)} – ${dmy(q.to)}`}
      controls={<>
        <DateField id="from" label="Nga" value={q.from} onChange={(from) => setQ({ from })} />
        <DateField id="to" label="Deri" value={q.to} onChange={(to) => setQ({ to })} />
      </>}
    >
      <ErrorBox error={error} />
      {r && (
        <div className="card max-w-3xl p-0">
          <table className="table">
            <tbody>
              {r.groups.map((g) => (
                <GroupBlock key={g.key} label={g.label} lines={g.lines} total={g.total} />
              ))}
              <tr className="text-base font-semibold">
                <td className="border-t-2 border-slate-800">Ndryshimi neto i parasë</td>
                <td className={`num border-t-2 border-slate-800 ${Number(r.netChange) < 0 ? 'text-red-700' : ''}`}>{eur(r.netChange)}</td>
              </tr>
              <tr><td>Paraja në fillim (arka dhe banka)</td>{amount(r.openingCash)}</tr>
              <tr className="font-semibold"><td>Paraja në fund</td>{amount(r.closingCash, true)}</tr>
            </tbody>
          </table>
        </div>
      )}
      {r && (
        <p className={`text-sm ${r.reconciled ? 'text-emerald-700' : 'text-red-700'}`}>
          {r.reconciled ? '✓ Ndryshimi përputhet me saldot e llogarive të arkës dhe bankës (11xx).' : 'Kujdes: ndryshimi nuk përputhet me saldot e llogarive 11xx.'}
        </p>
      )}
      <p className="text-xs text-slate-500 print:hidden">
        Nis nga fitimi i periudhës, shton amortizimin (shpenzim pa dalje parash) dhe ndryshimet e klientëve, stokut, TVSH-së dhe detyrimeve.
        Investimet janë blerjet e aseteve fikse (16xx); financimi kreditë (25xx) dhe kapitali. Gjendja fillestare e sjellë nga sistemi i vjetër
        dhe mbyllja e vitit nuk janë lëvizje parash.
      </p>
    </ReportShell>
  );
}

function GroupBlock({ label, lines, total }: { label: string; lines: Line[]; total: string }) {
  return (
    <>
      <tr className="bg-slate-50 font-medium"><td colSpan={2}>{label}</td></tr>
      {lines.length === 0 && <tr><td className="pl-8 text-slate-500">Pa lëvizje</td><td /></tr>}
      {lines.map((l, i) => (
        <tr key={`${l.code}-${i}`}>
          <td className="pl-8">{l.code && <span className="mr-2 font-mono text-xs text-slate-500">{l.code}</span>}{l.name}</td>
          <td className={`num ${Number(l.amount) < 0 ? 'text-red-700' : ''}`}>{eur(l.amount)}</td>
        </tr>
      ))}
      <tr className="font-medium">
        <td className="border-t border-slate-300">Gjithsej</td>
        <td className={`num border-t border-slate-300 ${Number(total) < 0 ? 'text-red-700' : ''}`}>{eur(total)}</td>
      </tr>
    </>
  );
}

export default function CashFlowPage() {
  return <Suspense><CashFlowReport /></Suspense>;
}
