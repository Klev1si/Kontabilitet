'use client';

import { useState } from 'react';
import { api, eur } from '@/lib/api';
import type { Employee } from '@/lib/payroll';

type Form = { id?: string; firstName: string; lastName: string; personalNo: string; position: string; startDate: string; endDate: string; primaryEmployer: boolean; grossSalary: string; iban: string };
const today = () => new Date().toISOString().slice(0, 10);
const blank = (): Form => ({ firstName: '', lastName: '', personalNo: '', position: '', startDate: today(), endDate: '', primaryEmployer: true, grossSalary: '', iban: '' });

export function Employees({ businessId, employees, canManage, onChange }: {
  businessId: string; employees: Employee[]; canManage: boolean; onChange: () => Promise<void>;
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [showLeft, setShowLeft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const now = today();
  const visible = employees.filter((e) => showLeft || !e.endDate || e.endDate >= now);
  const left = employees.length - employees.filter((e) => !e.endDate || e.endDate >= now).length;

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(undefined);
    const { id, ...body } = form;
    try {
      await api(`/businesses/${businessId}/payroll/employees${id ? `/${id}` : ''}`, {
        method: id ? 'PATCH' : 'POST',
        json: { ...body, endDate: body.endDate || null, grossSalary: body.grossSalary.replace(',', '.') },
      });
      setForm(null);
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: Employee) {
    if (!confirm(`Fshi ${e.firstName} ${e.lastName}? Lejohet vetëm nëse nuk ka paga.`)) return;
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/payroll/employees/${e.id}`, { method: 'DELETE' });
      await onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const field = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label" htmlFor={`emp-${k}`}>{label}</label>
      <input id={`emp-${k}`} className="input" value={String(form![k] ?? '')} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} {...props} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} /> Shfaq edhe të larguarit ({left})
        </label>
        {canManage && !form && <button className="btn" onClick={() => setForm(blank())}>+ Punonjës</button>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {form && (
        <div className="card space-y-3">
          <h2 className="font-semibold">{form.id ? 'Ndrysho punonjësin' : 'Punonjës i ri'}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {field('firstName', 'Emri')}
            {field('lastName', 'Mbiemri')}
            {field('personalNo', 'Numri personal', { inputMode: 'numeric', maxLength: 10, placeholder: '10 shifra' })}
            {field('position', 'Pozita')}
            {field('grossSalary', 'Paga bruto mujore (€)', { inputMode: 'decimal' })}
            {field('iban', 'IBAN (për pagesën)', { placeholder: 'XK05 …' })}
            {field('startDate', 'Fillimi i punës', { type: 'date' })}
            {field('endDate', 'Largimi (nëse ka)', { type: 'date' })}
            <div>
              <span className="label">Punëdhënësi</span>
              <div className="flex gap-4 pt-2 text-sm">
                <label className="flex items-center gap-1.5"><input type="radio" checked={form.primaryEmployer} onChange={() => setForm({ ...form, primaryEmployer: true })} /> Primar</label>
                <label className="flex items-center gap-1.5"><input type="radio" checked={!form.primaryEmployer} onChange={() => setForm({ ...form, primaryEmployer: false })} /> Sekondar (10%)</label>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button className="btn" disabled={busy} onClick={save}>Ruaj</button>
            <button className="btn-secondary" onClick={() => setForm(null)}>Anulo</button>
          </div>
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[820px]">
          <thead>
            <tr><th>Punonjësi</th><th className="w-32">Nr. personal</th><th>Pozita</th><th className="w-28">Fillimi</th><th className="w-24">Punëdhënësi</th><th className="w-28 num">Paga bruto</th><th className="w-28" /></tr>
          </thead>
          <tbody>
            {visible.map((e) => (
              <tr key={e.id} className={e.endDate && e.endDate < now ? 'text-slate-400' : ''}>
                <td>{e.firstName} {e.lastName}{e.endDate && <span className="ml-1 text-xs text-slate-500">· deri më {e.endDate}</span>}</td>
                <td className="tabular-nums">{e.personalNo}</td>
                <td>{e.position ?? '—'}</td>
                <td className="tabular-nums">{e.startDate}</td>
                <td>{e.primaryEmployer ? 'Primar' : 'Sekondar'}</td>
                <td className="num">{eur(e.grossSalary)}</td>
                <td className="text-right text-xs">
                  {canManage && <>
                    <button className="text-slate-500 hover:text-slate-900" onClick={() => setForm({ ...e, position: e.position ?? '', endDate: e.endDate ?? '', iban: e.iban ?? '' })}>Ndrysho</button>
                    <button className="ml-3 text-slate-500 hover:text-red-700" onClick={() => remove(e)}>Fshi</button>
                  </>}
                </td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka punonjës.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
