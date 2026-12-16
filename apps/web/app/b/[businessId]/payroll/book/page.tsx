'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, download, eur, MONTHS, type PayrollBook } from '@/lib/api';
import { PayrollTabs } from '@/components/payroll-tabs';

export default function PayrollBookPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [year, setYear] = useState(new Date().getFullYear());
  const [book, setBook] = useState<PayrollBook>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<PayrollBook>(`/businesses/${businessId}/payroll/book?year=${year}`).then(setBook, (e) => setError(e.message));
  }, [businessId, year]);

  const byMonth = new Map(book?.months.map((m) => [m.month, m]));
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
          <button className="btn-secondary" onClick={() => download(`/businesses/${businessId}/payroll/book.xlsx?year=${year}`).catch((e) => setError(e.message))}>Shkarko Excel</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <p className="text-sm text-slate-600">Paga bruto sipas muajve, vetëm nga listat e postuara. Përdoret për kontrollin vjetor të tatimit dhe të kontributeve.</p>
      <div className="card overflow-x-auto p-0">
        <table className="table text-xs">
          <thead>
            <tr>
              <th className="min-w-48">Punonjësi</th>
              {MONTHS.map((m) => <th key={m} className="num">{m.slice(0, 3)}</th>)}
              <th className="num">Bruto</th><th className="num">Pensioni</th><th className="num">Tatimi</th><th className="num">Neto</th>
            </tr>
          </thead>
          <tbody>
            {book?.employees.map((e) => (
              <tr key={e.employeeId}>
                <td><div className="font-medium">{e.fullName}</div><div className="text-slate-500">{e.personalNo}</div></td>
                {MONTHS.map((_, i) => <td key={i} className="num">{e.months[i + 1] ? eur(e.months[i + 1]) : ''}</td>)}
                <td className="num font-medium">{eur(e.sum.gross)}</td>
                <td className="num">{eur(Number(e.sum.employeePension) + Number(e.sum.employerPension))}</td>
                <td className="num">{eur(e.sum.tax)}</td>
                <td className="num">{eur(e.sum.net)}</td>
              </tr>
            ))}
            {book && book.employees.length === 0 && <tr><td colSpan={17} className="text-center text-slate-500">Nuk ka paga të postuara këtë vit.</td></tr>}
          </tbody>
          {book && book.employees.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td className="px-3 py-2">Totali</td>
                {MONTHS.map((_, i) => <td key={i} className="num px-3 py-2">{byMonth.get(i + 1) ? eur(byMonth.get(i + 1)!.gross) : ''}</td>)}
                <td className="num px-3 py-2">{eur(book.total.gross)}</td>
                <td className="num px-3 py-2">{eur(Number(book.total.employeePension) + Number(book.total.employerPension))}</td>
                <td className="num px-3 py-2">{eur(book.total.tax)}</td>
                <td className="num px-3 py-2">{eur(book.total.net)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
