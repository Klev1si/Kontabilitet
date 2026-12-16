'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, download, eur, type Account, type Employee, type PayrollRun } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { StatusBadge } from '@/components/payroll-tabs';

export default function PayrollRunPage() {
  const { businessId, runId } = useParams<{ businessId: string; runId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const url = `/businesses/${businessId}/payroll/runs/${runId}`;
  const [run, setRun] = useState<PayrollRun>();
  const [gross, setGross] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState<Employee[]>([]);
  const [money, setMoney] = useState<Account[]>([]);
  const [pay, setPay] = useState<{ what: 'net' | 'taxes'; date: string; moneyAccountId: string }>();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<PayrollRun>(url);
    setRun(r);
    setGross(Object.fromEntries(r.lines.map((l) => [l.employeeId, l.gross])));
  }, [url]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
    api<Employee[]>(`/businesses/${businessId}/payroll/employees`).then(setStaff, () => undefined);
    api<Account[]>(`/businesses/${businessId}/accounts`).then(
      (a) => setMoney(a.filter((x) => x.type === 'asset' && x.isPostable && x.isActive && /^11/.test(x.code))),
      () => undefined,
    );
  }, [load, businessId]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!run) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;
  const draft = run.status === 'draft';
  const editable = draft && can('payroll.manage');
  const changed = run.lines.length !== Object.keys(gross).length || run.lines.some((l) => Number(gross[l.employeeId] ?? -1) !== Number(l.gross));
  const missing = staff.filter((e) => e.isActive && !(e.id in gross));
  const saveLines = () => act(() => api(url, { method: 'PATCH', json: { lines: Object.entries(gross).map(([employeeId, g]) => ({ employeeId, gross: g })) } }));
  const pensions = Number(run.employeePension) + Number(run.employerPension);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/b/${businessId}/payroll`} className="text-sm text-blue-700 hover:underline">← Pagat</Link>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => download(`${url}/export.xlsx`).catch((e) => setError(e.message))}>Shkarko Excel</button>
          {editable && (
            <button className="btn-secondary text-red-700" disabled={busy}
              onClick={() => act(async () => { await api(url, { method: 'DELETE' }); router.push(`/b/${businessId}/payroll`); })}>Fshi draftin</button>
          )}
          {run.status === 'posted' && can('payroll.post') && (
            <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>Anulo listën</button>
          )}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {cancelling && (
        <div className="card space-y-3 border-red-200">
          <p className="text-sm text-slate-700">Anulimi bën storno të regjistrimit të pagave dhe të pagesave të regjistruara. Pastaj muaji mund të llogaritet sërish.</p>
          <div>
            <label className="label" htmlFor="reason">Arsyeja</label>
            <input className="input" id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button className="btn bg-red-700 hover:bg-red-800" disabled={busy || reason.trim().length < 3}
            onClick={() => act(async () => { await api(`${url}/cancel`, { method: 'POST', json: { reason } }); setCancelling(false); })}>
            Konfirmo anulimin
          </button>
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Pagat · {run.monthName} {run.year}</h1>
            <p className="text-sm text-slate-600">Data e regjistrimit: {run.postingDate} · {run.lines.length} punonjës</p>
            {run.notes && <p className="text-sm text-slate-600">{run.notes}</p>}
          </div>
          <StatusBadge status={run.status} />
        </div>
        {run.status === 'cancelled' && run.cancelReason && <p className="rounded-md bg-slate-100 p-3 text-sm">Anuluar: {run.cancelReason}</p>}
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Punonjësi</th><th className="w-24">Lloji</th><th className="num w-32">Bruto</th><th className="num w-24">Pensioni punonj.</th>
                <th className="num w-24">E tatueshme</th><th className="num w-24">Tatimi</th><th className="num w-28">Neto</th><th className="num w-24">Pensioni punëdh.</th>
                {editable && <th className="w-8" />}
              </tr>
            </thead>
            <tbody>
              {run.lines.filter((l) => !editable || l.employeeId in gross).map((l) => (
                <tr key={l.id}>
                  <td><div className="font-medium">{l.fullName}</div><div className="text-xs text-slate-500">{l.personalNo}</div></td>
                  <td>{l.employmentType === 'primary' ? 'Kryesor' : 'Dytësor'}</td>
                  <td className="num">
                    {editable ? (
                      <input className="input num" inputMode="decimal" aria-label={`Bruto për ${l.fullName}`} value={gross[l.employeeId] ?? ''}
                        onChange={(e) => setGross((g) => ({ ...g, [l.employeeId]: e.target.value }))} />
                    ) : eur(l.gross)}
                  </td>
                  <td className="num">{eur(l.employeePension)}</td>
                  <td className="num">{eur(l.taxable)}</td>
                  <td className="num">{eur(l.tax)}</td>
                  <td className="num font-medium">{eur(l.net)}</td>
                  <td className="num">{eur(l.employerPension)}</td>
                  {editable && (
                    <td><button className="text-slate-400 hover:text-red-700" title="Hiq nga lista" onClick={() => setGross((g) => { const x = { ...g }; delete x[l.employeeId]; return x; })}>✕</button></td>
                  )}
                </tr>
              ))}
              {editable && Object.keys(gross).filter((id) => !run.lines.some((l) => l.employeeId === id)).map((id) => {
                const e = staff.find((s) => s.id === id)!;
                return (
                  <tr key={id} className="bg-blue-50/40">
                    <td className="font-medium">{e.firstName} {e.lastName}</td>
                    <td>{e.employmentType === 'primary' ? 'Kryesor' : 'Dytësor'}</td>
                    <td className="num"><input className="input num" inputMode="decimal" value={gross[id]} onChange={(ev) => setGross((g) => ({ ...g, [id]: ev.target.value }))} /></td>
                    <td colSpan={5} className="text-xs text-slate-500">Llogaritet pas ruajtjes</td>
                    <td><button className="text-slate-400 hover:text-red-700" onClick={() => setGross((g) => { const x = { ...g }; delete x[id]; return x; })}>✕</button></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={2} className="px-3 py-2">Totali</td>
                <td className="num px-3 py-2">{eur(run.gross)}</td>
                <td className="num px-3 py-2">{eur(run.employeePension)}</td>
                <td className="num px-3 py-2">{eur(Number(run.gross) - Number(run.employeePension))}</td>
                <td className="num px-3 py-2">{eur(run.tax)}</td>
                <td className="num px-3 py-2">{eur(run.net)}</td>
                <td className="num px-3 py-2">{eur(run.employerPension)}</td>
                {editable && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
        {editable && (
          <div className="flex flex-wrap items-end gap-3">
            {missing.length > 0 && (
              <select className="input w-64" value="" aria-label="Shto punonjës" onChange={(e) => {
                const emp = staff.find((s) => s.id === e.target.value);
                if (emp) setGross((g) => ({ ...g, [emp.id]: emp.grossSalary }));
              }}>
                <option value="">Shto punonjës…</option>
                {missing.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
              </select>
            )}
            <button className="btn-secondary" disabled={busy || !changed} onClick={saveLines}>Ruaj ndryshimet</button>
            {can('payroll.post') && (
              <button className="btn ml-auto" disabled={busy || changed} title={changed ? 'Ruaj ndryshimet së pari' : undefined}
                onClick={() => act(() => api(`${url}/post`, { method: 'POST' }))}>Posto në libër</button>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="card space-y-2 text-sm">
          <h2 className="font-semibold">Regjistrimi kontabël</h2>
          <table className="table">
            <tbody>
              <tr><td>Db 5200 Pagat</td><td className="num">{eur(run.gross)}</td><td /></tr>
              <tr><td>Db 5210 Pensioni i punëdhënësit</td><td className="num">{eur(run.employerPension)}</td><td /></tr>
              <tr><td>Kr 2300 Pagat e pagueshme (neto)</td><td /><td className="num">{eur(run.net)}</td></tr>
              <tr><td>Kr 2310 Tatimi në paga</td><td /><td className="num">{eur(run.tax)}</td></tr>
              <tr><td>Kr 2320 Kontributet pensionale</td><td /><td className="num">{eur(pensions)}</td></tr>
            </tbody>
          </table>
          <p className="text-slate-600">Kostoja e plotë e punëdhënësit: <b>{eur(run.employerCost)} €</b></p>
          {run.journalEntryId && <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>Shih te Regjistrimet →</Link>}
        </div>
        <div className="card space-y-3 text-sm">
          <h2 className="font-semibold">Deklarata WM/CM dhe pagesat</h2>
          <p className="text-slate-600">Deklarohet dhe paguhet te ATK-ja deri më 15 të muajit pasues.</p>
          <table className="table">
            <tbody>
              <tr><td>Tatimi i mbajtur në paga</td><td className="num">{eur(run.tax)}</td></tr>
              <tr><td>Kontributet pensionale (5% + 5% ose më shumë)</td><td className="num">{eur(pensions)}</td></tr>
              <tr className="font-semibold"><td>Gjithsej për ATK-në</td><td className="num">{eur(run.dueToAtk)}</td></tr>
            </tbody>
          </table>
          {run.status === 'posted' && (
            <div className="space-y-2">
              <PaidRow label="Pagat neto te punonjësit" amount={run.net} paid={!!run.netPaidEntryId} canPay={can('payroll.post')} onPay={() => setPay({ what: 'net', date: new Date().toISOString().slice(0, 10), moneyAccountId: money.find((m) => m.code === '1110')?.id ?? money[0]?.id ?? '' })} />
              <PaidRow label="Tatimi dhe kontributet te ATK-ja" amount={run.dueToAtk} paid={!!run.taxesPaidEntryId} canPay={can('payroll.post')} onPay={() => setPay({ what: 'taxes', date: new Date().toISOString().slice(0, 10), moneyAccountId: money.find((m) => m.code === '1110')?.id ?? money[0]?.id ?? '' })} />
            </div>
          )}
          {pay && (
            <div className="space-y-3 rounded-md border border-slate-200 p-3">
              <p className="font-medium">{pay.what === 'net' ? 'Pagesa e pagave neto' : 'Pagesa te ATK-ja'}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="pay-date">Data</label>
                  <input className="input" id="pay-date" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
                </div>
                <div>
                  <label className="label" htmlFor="pay-acc">Nga</label>
                  <select className="input" id="pay-acc" value={pay.moneyAccountId} onChange={(e) => setPay({ ...pay, moneyAccountId: e.target.value })}>
                    {money.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button className="btn" disabled={busy || !pay.moneyAccountId} onClick={() => act(async () => { await api(`${url}/pay`, { method: 'POST', json: pay }); setPay(undefined); })}>Regjistro pagesën</button>
                <button className="btn-secondary" onClick={() => setPay(undefined)}>Mbyll</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PaidRow({ label, amount, paid, canPay, onPay }: { label: string; amount: string; paid: boolean; canPay: boolean; onPay: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>{label}: <b>{eur(amount)} €</b></span>
      {paid ? <span className="text-green-700">Paguar ✓</span> : canPay && Number(amount) > 0 ? <button className="btn-secondary py-1" onClick={onPay}>Regjistro pagesën</button> : <span className="text-amber-700">Pa paguar</span>}
    </div>
  );
}
