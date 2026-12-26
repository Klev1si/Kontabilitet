'use client';

import { Details } from './details';
import { useEffect, useMemo, useState } from 'react';
import { api, eur } from '@/lib/api';
import { MONTHS, employedIn, monthEnd, type Employee, type PayrollPreview, type PayrollRun } from '@/lib/payroll';

/** Muaji i kaluar: pagat zakonisht llogariten në fillim të muajit pasues. */
function lastMonth() {
  const d = new Date();
  return d.getMonth() === 0 ? { year: d.getFullYear() - 1, month: 12 } : { year: d.getFullYear(), month: d.getMonth() };
}

export function NewRun({ businessId, employees, onCancel, onDone }: {
  businessId: string; employees: Employee[]; onCancel: () => void; onDone: (r: PayrollRun) => void;
}) {
  const [{ year, month }, setPeriod] = useState(lastMonth);
  const [payDate, setPayDate] = useState('');
  const eligible = useMemo(() => employees.filter((e) => employedIn(e, year, month)), [employees, year, month]);
  const [rows, setRows] = useState<Record<string, { on: boolean; gross: string }>>({});
  const [preview, setPreview] = useState<PayrollPreview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Kur ndryshon muaji: të gjithë punonjësit e muajit me pagën e tyre bruto.
  useEffect(() => {
    setRows(Object.fromEntries(eligible.map((e) => [e.id, { on: true, gross: e.grossSalary }])));
  }, [eligible]);

  const body = useMemo(() => ({
    year, month, payDate: payDate || undefined,
    lines: eligible.filter((e) => rows[e.id]?.on).map((e) => ({ employeeId: e.id, gross: rows[e.id].gross.replace(',', '.') })),
  }), [year, month, payDate, eligible, rows]);

  useEffect(() => {
    if (!body.lines.length) { setPreview(undefined); return; }
    setPreview(undefined);
    let live=true;
    const t = setTimeout(() => {
      api<PayrollPreview>(`/businesses/${businessId}/payroll/preview`, { method: 'POST', json: body })
        .then((p) => { if(!live)return; setPreview(p); setError(undefined); }, (e) => { if(!live)return; setPreview(undefined); setError(e.message); });
    }, 250);
    return () => {live=false;clearTimeout(t)};
  }, [businessId, body]);

  async function post() {
    setBusy(true);
    setError(undefined);
    try {
      onDone(await api<PayrollRun>(`/businesses/${businessId}/payroll/runs`, { method: 'POST', json: {...body,review:preview?.review} }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const line = (id: string) => preview?.lines.find((l) => l.employeeId === id);

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <h2 className="mr-auto text-lg font-semibold">Llogarit pagat</h2>
        <div>
          <label className="label" htmlFor="pr-month">Muaji</label>
          <select id="pr-month" className="input w-36" value={month} onChange={(e) => setPeriod({ year, month: Number(e.target.value) })}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pr-year">Viti</label>
          <input id="pr-year" className="input w-24" type="number" value={year} onChange={(e) => setPeriod({ year: Number(e.target.value), month })} />
        </div>
        <div>
          <label className="label" htmlFor="pr-pay">Data e pagesës</label>
          <input id="pr-pay" className="input w-40" type="date" value={payDate} placeholder={monthEnd(year, month)} onChange={(e) => setPayDate(e.target.value)} />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="table min-w-[900px]">
          <thead>
            <tr><th className="w-8" /><th>Punonjësi</th><th className="w-32 num">Bruto bazë</th><th className="num">Pensioni</th><th className="num">E tatueshme</th><th className="num">Tatimi</th><th className="num">Neto</th><th className="num">Punëdhënësi</th></tr>
          </thead>
          <tbody>
            {eligible.map((e) => {
              const r = rows[e.id];
              const l = r?.on ? line(e.id) : undefined;
              return (
                <tr key={e.id} className={r?.on ? '' : 'text-slate-400'}>
                  <td><input type="checkbox" aria-label={`Përfshi ${e.firstName} ${e.lastName}`} checked={r?.on ?? false} onChange={(ev) => setRows({ ...rows, [e.id]: { ...r, on: ev.target.checked } })} /></td>
                  <td>{e.firstName} {e.lastName}<span className="ml-1 text-xs text-slate-500">{e.primaryEmployer ? '' : '· sekondar'}{e.endDate ? ` · deri më ${e.endDate}` : ''}</span><Details line={l}/></td>
                  <td><input aria-label={`Paga bruto ${e.firstName} ${e.lastName}`} className="input py-1 text-right" inputMode="decimal" disabled={!r?.on} value={r?.gross ?? ''}
                    onChange={(ev) => setRows({ ...rows, [e.id]: { ...r, gross: ev.target.value } })} /></td>
                  <td className="num">{l && eur(l.pensionEmployee)}</td>
                  <td className="num">{l && eur(l.taxable)}</td>
                  <td className="num">{l && eur(l.tax)}</td>
                  <td className="num font-medium">{l && eur(l.net)}</td>
                  <td className="num">{l && eur(l.pensionEmployer)}</td>
                </tr>
              );
            })}
            {eligible.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500">Asnjë punonjës në punë në {MONTHS[month - 1]} {year}.</td></tr>}
            {preview && (
              <tr className="border-t-2 border-slate-300 font-semibold">
                <td /><td>Gjithsej ({preview.lines.length})</td><td className="num">{eur(preview.totals.gross)}</td><td className="num">{eur(preview.totals.pensionEmployee)}</td>
                <td className="num">{eur(preview.totals.taxable)}</td><td className="num">{eur(preview.totals.tax)}</td><td className="num">{eur(preview.totals.net)}</td><td className="num">{eur(preview.totals.pensionEmployer)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {preview && (
        <p className="text-sm text-slate-600">
          Për transferim {eur(preview.payable.net)} €. Regjistrimi më <span className="tabular-nums">{preview.entryDate}</span>; kosto e punëdhënësit {eur(preview.employerCost)} €.
          Deri më <span className="font-medium tabular-nums">{preview.due}</span>: tatimi {eur(preview.payable.tax)} € te ATK
          dhe kontributet {eur(preview.payable.pension)} € te Trusti. Rregullat në fuqi nga {preview.rulesFrom}.
        </p>
      )}
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy || !preview} onClick={post}>Posto listëpagesën</button>
        <button className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </div>
  );
}
