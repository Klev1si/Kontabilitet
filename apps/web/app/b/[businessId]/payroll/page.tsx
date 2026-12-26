'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { useQueryParams } from '../reports/shell';
import { period, type Employee, type PayrollRunSummary } from '@/lib/payroll';
import { Employees } from './employees';
import { NewRun } from './new-run';

function Payroll() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('payroll.manage') ?? false;
  const [q, setQ] = useQueryParams({ tab: 'runs' });
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [runs, setRuns] = useState<PayrollRunSummary[]>();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    const [e, r] = await Promise.all([
      api<Employee[]>(`/businesses/${businessId}/payroll/employees`),
      api<PayrollRunSummary[]>(`/businesses/${businessId}/payroll/runs`),
    ]);
    setEmployees(e);
    setRuns(r);
  }, [businessId]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Pagat</h1>
          <Link className="btn-secondary" href={`/b/${businessId}/payroll/book`}>Libri i pagave</Link>
          <p className="text-sm text-slate-500">Pensioni bazë 5% + 5% me shtesat e caktuara te Personeli, tatimi në paga 0 / 8 / 10% (punëdhënësi sekondar 10%); deklarimi dhe pagesa deri më 15 të muajit pasues.</p>
        </div>
        {canManage && q.tab === 'runs' && !creating && (
          <button className="btn" disabled={employees.length === 0} title={employees.length ? undefined : 'Shto së pari punonjësit'} onClick={() => setCreating(true)}>Llogarit pagat</button>
        )}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="flex gap-3 border-b border-slate-200">
        {([['runs', 'Listëpagesat'], ['employees', `Punonjësit (${employees.length})`]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setQ({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${q.tab === k ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>

      {q.tab === 'runs' && (
        <>
          {creating && (
            <NewRun businessId={businessId} employees={employees} onCancel={() => setCreating(false)}
              onDone={(r) => router.push(`/b/${businessId}/payroll/${r.id}`)} />
          )}
          <div className="card overflow-x-auto p-0">
            <table className="table min-w-[820px]">
              <thead>
                <tr><th>Muaji</th><th className="w-24 num">Punonjës</th><th className="w-28 num">Bruto</th><th className="w-28 num">Pensioni</th><th className="w-28 num">Tatimi</th><th className="w-28 num">Neto</th><th className="w-28">Paguar më</th></tr>
              </thead>
              <tbody>
                {runs?.map((r) => (
                  <tr key={r.id} className={r.status === 'cancelled' ? 'text-slate-400' : ''}>
                    <td>
                      <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/payroll/${r.id}`}>{period(r.year, r.month)}</Link>
                      {r.status === 'cancelled' && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Anuluar</span>}
                    </td>
                    <td className="num">{r.employeeCount}</td>
                    <td className="num">{eur(r.gross)}</td>
                    <td className="num">{eur(Number(r.pensionEmployee) + Number(r.pensionEmployer))}</td>
                    <td className="num">{eur(r.tax)}</td>
                    <td className="num font-medium">{eur(r.net)}</td>
                    <td className="tabular-nums">{r.payDate}</td>
                  </tr>
                ))}
                {runs?.length === 0 && (
                  <tr><td colSpan={7} className="text-center text-slate-500">
                    {employees.length ? 'Nuk ka ende listëpagesa.' : 'Shto së pari punonjësit te “Punonjësit”.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {q.tab === 'employees' && <Employees businessId={businessId} employees={employees} canManage={canManage} onChange={load} />}
    </div>
  );
}

export default function PayrollPage() {
  return (
    <Suspense>
      <Payroll />
    </Suspense>
  );
}
