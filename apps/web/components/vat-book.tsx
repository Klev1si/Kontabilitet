'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { ReportTabs, VAT_TABS } from '@/components/report-tabs';
import { monthRange } from '@/lib/report-utils';

type Column = { key: string; label: string; computed?: boolean };
type Row = {
  no: number; invoiceId: string; date: string; number: string; isCreditNote: boolean; originalNumber: string | null;
  partnerName: string; partnerId: string; partnerVatNumber: string; values: Record<string, string>; bookedVat: string; warnings: string[];
};
type Book = {
  business: { name: string; nui: string | null; vatNumber: string | null };
  columns: Column[]; rows: Row[]; totals: Record<string, string>; bookedVat: string;
};

/** Kolonat që shfaqen gjithmonë në ekran, edhe kur janë zero. */
const ALWAYS = { sale: ['12', '14', 'K1', 'K2', '30'], purchase: ['43', '45', '53', 'K1', 'K2', '67'] };

/**
 * Libri i shitjeve ose i blerjeve për një muaj, me kolonat e EDI-t të ATK-së.
 * Shkarko Excel jep skedarin për "Ngarko Librin" në EDI.
 */
export function VatBook({ kind }: { kind: 'sale' | 'purchase' }) {
  const { businessId } = useParams<{ businessId: string }>();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [book, setBook] = useState<Book>();
  const [error, setError] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const title = kind === 'sale' ? 'Libri i shitjeve' : 'Libri i blerjeve';
  const partnerLabel = kind === 'sale' ? 'Blerësi' : 'Shitësi';
  const { from, to } = monthRange(Number(month.slice(0, 4)), Number(month.slice(5, 7)));

  useEffect(() => {
    setError(undefined);
    api<Book>(`/businesses/${businessId}/reports/vat-book?kind=${kind}&from=${from}&to=${to}`).then(setBook, (e) => setError(e.message));
  }, [businessId, kind, from, to]);

  const downloadXlsx = async () => {
    setError(undefined);
    const res = await fetch(`/api/businesses/${businessId}/reports/vat-book/edi.xlsx?kind=${kind}&from=${from}&to=${to}`, { credentials: 'include' });
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).message ?? 'Shkarkimi dështoi');
      return;
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'libri.xlsx';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cols = book?.columns.filter((c) => showAll || ALWAYS[kind].includes(c.key) || book.totals[c.key] !== '0.00'
    || book.rows.some((r) => r.values[c.key] !== '0.00')) ?? [];
  const vatKey = kind === 'sale' ? '30' : '67';
  const warnings = book?.rows.reduce((n, r) => n + r.warnings.length, 0) ?? 0;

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
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <div>
            <label className="label" htmlFor="month">Muaji</label>
            <input className="input" id="month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Të gjitha kolonat
          </label>
          <button className="btn" onClick={downloadXlsx} disabled={!book}>Shkarko Excel për EDI</button>
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {warnings > 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          {warnings} paralajmërim{warnings === 1 ? '' : 'e'} te rreshtat e shënuar. EDI e refuzon gjithë librin kur një numër (NUI, nr. fiskal, nr. TVSH) është gabim; rregulloji te Partnerët para ngarkimit.
        </p>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Nr.</th><th>Data</th><th>Nr. i faturës</th><th>{partnerLabel}</th><th>Numri fiskal / NUI<br /><span className="font-normal">Nr. TVSH</span></th>
              {cols.map((c) => (
                <th key={c.key} className={`num ${c.computed ? 'bg-slate-50' : ''}`} title={c.label}>
                  [{c.key}]<div className="max-w-28 whitespace-normal text-[10px] font-normal leading-tight text-slate-500">{c.label}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {book?.rows.map((r) => (
              <tr key={r.invoiceId} className={r.warnings.length ? 'bg-amber-50' : ''}>
                <td className="tabular-nums">{r.no}</td>
                <td className="whitespace-nowrap tabular-nums">{r.date.split('-').reverse().join('.')}</td>
                <td>
                  <Link className="whitespace-nowrap text-blue-700 hover:underline print:text-inherit" href={`/b/${businessId}/invoices/${r.invoiceId}`}>{r.number || '—'}</Link>
                  {r.isCreditNote && <div className="text-xs text-slate-500">kreditore për {r.originalNumber}</div>}
                </td>
                <td>
                  {r.partnerName}
                  {r.warnings.map((w) => <div key={w} className="text-xs text-amber-800">⚠ {w}</div>)}
                </td>
                <td className="text-xs text-slate-600">{r.partnerId || '—'}{r.partnerVatNumber ? <><br />{r.partnerVatNumber}</> : null}</td>
                {cols.map((c) => (
                  <td key={c.key} className={`num ${c.computed ? 'bg-slate-50 font-medium' : ''}`}>{r.values[c.key] === '0.00' ? '' : eur(r.values[c.key])}</td>
                ))}
              </tr>
            ))}
            {book && book.rows.length === 0 && (
              <tr><td colSpan={5 + cols.length} className="text-center text-slate-500">Asnjë faturë në këtë muaj. Excel-i del me kodin 0 (libër pa transaksione).</td></tr>
            )}
          </tbody>
          {book && book.rows.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={5} className="px-3 py-2">Gjithsej</td>
                {cols.map((c) => <td key={c.key} className="num px-3 py-2">{eur(book.totals[c.key])}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {book && book.totals[vatKey] !== book.bookedVat && (
        <p className="text-sm text-amber-800">
          TVSH sipas formulës së EDI-t është {eur(book.totals[vatKey])}, ndërsa në faturat e regjistruara {eur(book.bookedVat)}. Dallimi vjen nga rrumbullakimi për rresht.
        </p>
      )}
      <div className="space-y-1 text-xs text-slate-500 print:hidden">
        <p>
          Kolonat ndjekin udhëzuesit e ATK-së për librin e {kind === 'sale' ? 'shitjes' : 'blerjes'}. {kind === 'sale'
            ? 'Faturat kreditore që lëshon ti nuk dalin këtu, por te libri i blerjeve (kolona 53/55). Kreditoret që merr nga furnitorët dalin këtu te 16/18.'
            : 'Këtu dalin edhe faturat kreditore që lëshon ti (53/55). Blerjet e aseteve afatgjata (llogaritë 16xx–19xx) dalin te 47/49.'}
        </p>
        <p>Excel-i ndërtohet mbi shabllonin zyrtar të ATK-së (FINAL MOSTRA). Në EDI: Shërbimet → {kind === 'sale' ? 'Libri i Shitjes' : 'Libri i Blerjes'} → Ngarko Librin, zgjidh periudhën dhe ngarko skedarin.</p>
      </div>
    </div>
  );
}
