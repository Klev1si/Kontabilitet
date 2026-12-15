'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { ReportTabs, VAT_TABS } from '@/components/report-tabs';
import { downloadCsv, monthRange } from '@/lib/report-utils';

type Amounts = { net18: string; vat18: string; net8: string; vat8: string; net0: string; gross: string };
type Row = Amounts & {
  no: number; id: string; date: string; number: string | null; isCreditNote: boolean; originalNumber: string | null;
  partnerName: string; partnerNui: string | null; partnerVatNumber: string | null;
};
type Book = { business: { name: string; nui: string | null; vatNumber: string | null }; rows: Row[]; totals: Amounts };

/** Libri i shitjeve ose i blerjeve për një muaj, me printim dhe eksport CSV. */
export function VatBook({ kind }: { kind: 'sale' | 'purchase' }) {
  const { businessId } = useParams<{ businessId: string }>();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [book, setBook] = useState<Book>();
  const [error, setError] = useState<string>();
  const title = kind === 'sale' ? 'Libri i shitjeve' : 'Libri i blerjeve';
  const partnerLabel = kind === 'sale' ? 'Blerësi' : 'Furnitori';
  const { from, to } = monthRange(Number(month.slice(0, 4)), Number(month.slice(5, 7)));

  useEffect(() => {
    setError(undefined);
    api<Book>(`/businesses/${businessId}/reports/vat-book?kind=${kind}&from=${from}&to=${to}`).then(setBook, (e) => setError(e.message));
  }, [businessId, kind, from, to]);

  const exportCsv = () => {
    if (!book) return;
    const head = ['Nr.', 'Data', 'Nr. i faturës', 'Lloji', partnerLabel, 'NUI', 'Nr. TVSH', 'Baza 18%', 'TVSH 18%', 'Baza 8%', 'TVSH 8%', 'Baza 0% / e liruar', 'Gjithsej'];
    const body = book.rows.map((r) => [
      r.no, r.date, r.number, r.isCreditNote ? `Kreditore për ${r.originalNumber ?? ''}` : 'Faturë', r.partnerName, r.partnerNui, r.partnerVatNumber,
      r.net18, r.vat18, r.net8, r.vat8, r.net0, r.gross,
    ]);
    const t = book.totals;
    downloadCsv(`${kind === 'sale' ? 'libri-shitjeve' : 'libri-blerjeve'}-${month}.csv`, [
      head, ...body, ['', '', '', '', 'Gjithsej', '', '', t.net18, t.vat18, t.net8, t.vat8, t.net0, t.gross],
    ]);
  };

  return (
    <div className="space-y-6">
      <ReportTabs tabs={VAT_TABS} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {book && (
            <p className="text-sm text-slate-500">
              {book.business.name}{book.business.nui ? ` · NUI ${book.business.nui}` : ''}{book.business.vatNumber ? ` · Nr. TVSH ${book.business.vatNumber}` : ''} · {from} – {to}
            </p>
          )}
        </div>
        <div className="flex items-end gap-3 print:hidden">
          <div>
            <label className="label" htmlFor="month">Muaji</label>
            <input className="input" id="month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </div>
          <button className="btn-secondary" onClick={exportCsv} disabled={!book?.rows.length}>Shkarko CSV</button>
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Nr.</th><th>Data</th><th>Nr. i faturës</th><th>{partnerLabel}</th><th>NUI / Nr. TVSH</th>
              <th className="num">Baza 18%</th><th className="num">TVSH 18%</th>
              <th className="num">Baza 8%</th><th className="num">TVSH 8%</th>
              <th className="num">Baza 0%</th><th className="num">Gjithsej</th>
            </tr>
          </thead>
          <tbody>
            {book?.rows.map((r) => (
              <tr key={r.id}>
                <td className="tabular-nums">{r.no}</td>
                <td className="tabular-nums">{r.date}</td>
                <td>
                  <Link className="whitespace-nowrap text-blue-700 hover:underline print:text-inherit" href={`/b/${businessId}/invoices/${r.id}`}>{r.number ?? '—'}</Link>
                  {r.isCreditNote && <div className="text-xs text-slate-500">kreditore për {r.originalNumber}</div>}
                </td>
                <td>{r.partnerName}</td>
                <td className="text-xs text-slate-600">{r.partnerNui ?? '—'}{r.partnerVatNumber ? <><br />{r.partnerVatNumber}</> : null}</td>
                <td className="num">{eur(r.net18)}</td><td className="num">{eur(r.vat18)}</td>
                <td className="num">{eur(r.net8)}</td><td className="num">{eur(r.vat8)}</td>
                <td className="num">{eur(r.net0)}</td><td className="num font-medium">{eur(r.gross)}</td>
              </tr>
            ))}
            {book && book.rows.length === 0 && (
              <tr><td colSpan={11} className="text-center text-slate-500">Asnjë faturë e lëshuar në këtë muaj.</td></tr>
            )}
          </tbody>
          {book && book.rows.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={5} className="px-3 py-2">Gjithsej</td>
                <td className="num px-3 py-2">{eur(book.totals.net18)}</td><td className="num px-3 py-2">{eur(book.totals.vat18)}</td>
                <td className="num px-3 py-2">{eur(book.totals.net8)}</td><td className="num px-3 py-2">{eur(book.totals.vat8)}</td>
                <td className="num px-3 py-2">{eur(book.totals.net0)}</td><td className="num px-3 py-2">{eur(book.totals.gross)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-slate-500 print:hidden">
        Përfshin faturat e lëshuara me datë në këtë muaj; faturat kreditore dalin me minus, ato të anuluara nuk përfshihen.
        Kolonat ndihmojnë për plotësimin e librit në EDI të ATK-së; kontrolloji para dorëzimit.
      </p>
    </div>
  );
}
