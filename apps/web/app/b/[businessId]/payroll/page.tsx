'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, MONTHS, type PayrollRun, type PayrollRunSummary, type Payslip } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { PayrollTabs, StatusBadge } from '@/components/payroll-tabs';

export default function PayrollPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('payroll.manage') ?? false;
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [rows, setRows] = useState<PayrollRunSummary[]>([]);
  const [newMonth, setNewMonth] = useState(now.getMonth() + 1);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(undefined);
    api<PayrollRunSummary[]>(`/businesses/${businessId}/payroll/runs?year=${year}`).then(setRows, (e) => setError(e.message));
  }, [businessId, year]);

  async function create() {
    setBusy(true);
    setError(undefined);
    try {
      const run = await api<PayrollRun>(`/businesses/${businessId}/payroll/runs`, { method: 'POST', json: { year, month: newMonth } });
      router.push(`/b/${businessId}/payroll/runs/${run.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const posted = rows.filter((r) => r.status === 'posted');
  const sum = (k: 'gross' | 'tax' | 'net' | 'employeePension' | 'employerPension') => posted.reduce((s, r) => s + Math.round(Number(r[k]) * 100), 0) / 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold">Pagat</h1>
          <PayrollTabs />
        </div>
        <div className="flex items-end gap-3">
          <div>
            <label className="label" htmlFor="year">Viti</label>
            <input className="input w-24" id="year" type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} />
          </div>
          {canManage && (
            <>
              <div>
                <label className="label" htmlFor="month">Muaji</label>
                <select className="input" id="month" value={newMonth} onChange={(e) => setNewMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
              </div>
              <button className="btn" disabled={busy} onClick={create}>Llogarit pagat e muajit</button>
            </>
          )}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Muaji</th><th className="num w-20">Punonjës</th><th className="num w-28">Bruto</th><th className="num w-28">Pensioni</th>
              <th className="num w-28">Tatimi</th><th className="num w-28">Neto</th><th className="w-40">Paguar</th><th className="w-24">Statusi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`cursor-pointer hover:bg-slate-50 ${r.status === 'cancelled' ? 'text-slate-400' : ''}`} onClick={() => router.push(`/b/${businessId}/payroll/runs/${r.id}`)}>
                <td className="font-medium">{MONTHS[r.month - 1]} {r.year}</td>
                <td className="num">{r.employeeCount}</td>
                <td className="num">{eur(r.gross)}</td>
                <td className="num">{eur(Number(r.employeePension) + Number(r.employerPension))}</td>
                <td className="num">{eur(r.tax)}</td>
                <td className="num font-medium">{eur(r.net)}</td>
                <td className="text-xs">
                  {r.status === 'posted' && (
                    <>
                      <span className={r.netPaid ? 'text-green-700' : 'text-amber-700'}>Neto {r.netPaid ? '✓' : '·'}</span>{' · '}
                      <span className={r.taxesPaid ? 'text-green-700' : 'text-amber-700'}>ATK {r.taxesPaid ? '✓' : '·'}</span>
                    </>
                  )}
                </td>
                <td><StatusBadge status={r.status} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka lista pagash për këtë vit.</td></tr>}
          </tbody>
          {posted.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td className="px-3 py-2 text-sm text-slate-500" colSpan={2}>Totali i postuar</td>
                <td className="num px-3 py-2">{eur(sum('gross'))}</td>
                <td className="num px-3 py-2">{eur(sum('employeePension') + sum('employerPension'))}</td>
                <td className="num px-3 py-2">{eur(sum('tax'))}</td>
                <td className="num px-3 py-2">{eur(sum('net'))}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Calculator businessId={businessId} />
    </div>
  );
}

function Calculator({ businessId }: { businessId: string }) {
  const now = new Date();
  const [mode, setMode] = useState<'gross' | 'net'>('gross');
  const [value, setValue] = useState('1000');
  const [type, setType] = useState<'primary' | 'secondary'>('primary');
  const [eeRate, setEeRate] = useState('5');
  const [erRate, setErRate] = useState('5');
  const [slip, setSlip] = useState<Payslip>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const v = value.trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(v)) return;
    const q = new URLSearchParams({ year: String(now.getFullYear()), month: String(now.getMonth() + 1), employmentType: type, employeePensionRate: eeRate, employerPensionRate: erRate, [mode]: v });
    const t = setTimeout(() => {
      api<Payslip>(`/businesses/${businessId}/payroll/calculate?${q}`).then((s) => { setSlip(s); setError(undefined); }, (e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, mode, value, type, eeRate, erRate]);

  const row = (label: string, v?: string, strong = false) => (
    <tr className={strong ? 'font-semibold' : ''}><td>{label}</td><td className="num">{v ? eur(v) : ''}</td></tr>
  );

  return (
    <div className="card space-y-4">
      <h2 className="font-semibold">Llogaritësi i pagës</h2>
      <div className="grid gap-3 sm:grid-cols-5">
        <div>
          <label className="label" htmlFor="calc-mode">Nga</label>
          <select className="input" id="calc-mode" value={mode} onChange={(e) => setMode(e.target.value as 'gross' | 'net')}>
            <option value="gross">Paga bruto</option><option value="net">Paga neto</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="calc-value">Shuma (€)</label>
          <input className="input num" id="calc-value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="calc-type">Punëdhënësi</label>
          <select className="input" id="calc-type" value={type} onChange={(e) => setType(e.target.value as 'primary' | 'secondary')}>
            <option value="primary">Kryesor</option><option value="secondary">Dytësor (10%)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="calc-ee">Pensioni punonjësi %</label>
          <input className="input num" id="calc-ee" value={eeRate} onChange={(e) => setEeRate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="calc-er">Pensioni punëdhënësi %</label>
          <input className="input num" id="calc-er" value={erRate} onChange={(e) => setErRate(e.target.value)} />
        </div>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {slip && (
        <div className="grid gap-6 sm:grid-cols-2">
          <table className="table">
            <tbody>
              {row('Paga bruto', slip.gross, true)}
              {row(`Pensioni i punonjësit (${eeRate}%)`, slip.employeePension)}
              {row('Paga e tatueshme', slip.taxable)}
              {row('Tatimi në paga', slip.tax)}
              {row('Paga neto', slip.net, true)}
              {row(`Pensioni i punëdhënësit (${erRate}%)`, slip.employerPension)}
              {row('Kostoja e punëdhënësit', slip.employerCost, true)}
            </tbody>
          </table>
          <div className="text-sm text-slate-600">
            <p className="mb-2 font-medium text-slate-700">Shkallët e tatimit (mujore, punëdhënësi kryesor)</p>
            <ul className="space-y-1">
              {slip.rules.primary.map((b, i, all) => (
                <li key={i}>{i === 0 ? '0' : eur(all[i - 1].upTo!)} – {b.upTo === null ? 'e lart' : eur(b.upTo)} €: <b>{b.rate}%</b></li>
              ))}
              <li>Punëdhënësi dytësor: <b>{slip.rules.secondaryRate}%</b> fikse</li>
            </ul>
            <p className="mt-3 text-xs text-slate-500">Tatimi llogaritet mbi pagën pas kontributit pensional të punonjësit. Kontributi i punëdhënësit nuk zbritet nga paga.</p>
          </div>
        </div>
      )}
    </div>
  );
}
