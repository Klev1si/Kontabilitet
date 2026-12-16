'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, type Employee } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { PayrollTabs } from '@/components/payroll-tabs';

type Form = {
  firstName: string; lastName: string; personalNo: string; position: string; startDate: string; endDate: string;
  employmentType: 'primary' | 'secondary'; grossSalary: string; employeePensionRate: string; employerPensionRate: string; iban: string; isActive: boolean;
};
const empty = (): Form => ({
  firstName: '', lastName: '', personalNo: '', position: '', startDate: new Date().toISOString().slice(0, 10), endDate: '',
  employmentType: 'primary', grossSalary: '', employeePensionRate: '5', employerPensionRate: '5', iban: '', isActive: true,
});

export default function EmployeesPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('payroll.manage') ?? false;
  const url = `/businesses/${businessId}/payroll/employees`;
  const [rows, setRows] = useState<Employee[]>([]);
  const [editing, setEditing] = useState<string | 'new'>();
  const [form, setForm] = useState<Form>(empty());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Employee[]>(url).then(setRows, (e) => setError(e.message)), [url]);
  useEffect(() => { load(); }, [load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  function edit(e?: Employee) {
    setError(undefined);
    if (!e) { setForm(empty()); setEditing('new'); return; }
    setForm({
      firstName: e.firstName, lastName: e.lastName, personalNo: e.personalNo, position: e.position ?? '', startDate: e.startDate, endDate: e.endDate ?? '',
      employmentType: e.employmentType, grossSalary: e.grossSalary, employeePensionRate: String(Number(e.employeePensionRate)),
      employerPensionRate: String(Number(e.employerPensionRate)), iban: e.iban ?? '', isActive: e.isActive,
    });
    setEditing(e.id);
  }
  async function save() {
    setBusy(true);
    setError(undefined);
    const body = { ...form, position: form.position || undefined, iban: form.iban || undefined, endDate: form.endDate || null };
    try {
      if (editing === 'new') await api(url, { method: 'POST', json: body });
      else await api(`${url}/${editing}`, { method: 'PATCH', json: body });
      setEditing(undefined);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(e: Employee) {
    setError(undefined);
    try {
      await api(`${url}/${e.id}`, { method: 'DELETE' });
      setEditing(undefined);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const field = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label" htmlFor={`emp-${k}`}>{label}</label>
      <input className="input" id={`emp-${k}`} value={form[k] as string} onChange={(e) => set(k, e.target.value as never)} {...props} />
    </div>
  );
  const current = rows.find((r) => r.id === editing);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold">Pagat</h1>
          <PayrollTabs />
        </div>
        {canManage && <button className="btn" onClick={() => edit()}>Punonjës i ri</button>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {editing && (
        <div className="card space-y-4">
          <h2 className="font-semibold">{editing === 'new' ? 'Punonjës i ri' : `${current?.firstName} ${current?.lastName}`}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {field('firstName', 'Emri')}
            {field('lastName', 'Mbiemri')}
            {field('personalNo', 'Numri personal', { inputMode: 'numeric', maxLength: 10 })}
            {field('position', 'Pozita')}
            {field('startDate', 'Data e fillimit', { type: 'date' })}
            {field('endDate', 'Data e largimit', { type: 'date' })}
            <div>
              <label className="label" htmlFor="emp-type">Punëdhënësi</label>
              <select className="input" id="emp-type" value={form.employmentType} onChange={(e) => set('employmentType', e.target.value as Form['employmentType'])}>
                <option value="primary">Kryesor (tatim progresiv)</option>
                <option value="secondary">Dytësor (10% fikse)</option>
              </select>
            </div>
            {field('grossSalary', 'Paga bruto mujore (€)', { inputMode: 'decimal' })}
            {field('iban', 'IBAN')}
            {field('employeePensionRate', 'Pensioni i punonjësit % (5–15)', { inputMode: 'decimal' })}
            {field('employerPensionRate', 'Pensioni i punëdhënësit % (5–15)', { inputMode: 'decimal' })}
            <label className="mt-7 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Aktiv
            </label>
          </div>
          <div className="flex gap-3">
            <button className="btn" disabled={busy} onClick={save}>Ruaj</button>
            <button className="btn-secondary" onClick={() => setEditing(undefined)}>Mbyll</button>
            {current && <button className="btn-secondary ml-auto text-red-700" onClick={() => remove(current)}>Fshi</button>}
          </div>
        </div>
      )}

      <div className="card p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Emri dhe mbiemri</th><th className="w-32">Numri personal</th><th>Pozita</th><th className="w-28">Punëdhënësi</th>
              <th className="w-28">Fillimi</th><th className="num w-28">Bruto</th><th className="num w-24">Pensioni</th><th className="w-20">Statusi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className={`${canManage ? 'cursor-pointer hover:bg-slate-50' : ''} ${e.isActive ? '' : 'text-slate-400'}`} onClick={() => canManage && edit(e)}>
                <td className="font-medium">{e.firstName} {e.lastName}</td>
                <td className="tabular-nums">{e.personalNo}</td>
                <td>{e.position ?? ''}</td>
                <td>{e.employmentType === 'primary' ? 'Kryesor' : 'Dytësor'}</td>
                <td className="tabular-nums">{e.startDate}{e.endDate ? ` – ${e.endDate}` : ''}</td>
                <td className="num">{eur(e.grossSalary)}</td>
                <td className="num">{Number(e.employeePensionRate)}% + {Number(e.employerPensionRate)}%</td>
                <td className="text-xs">{e.isActive ? 'Aktiv' : 'Joaktiv'}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka punonjës ende.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
