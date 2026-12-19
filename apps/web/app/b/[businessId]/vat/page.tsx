'use client';

import Link from 'next/link';
import { ExportButtons } from '@/components/export-buttons';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DeclarationBox } from '@/components/declaration-box';
import { EdiPanel } from '@/components/edi-panel';
import { api, eur } from '@/lib/api';

type BookRow = {
  documentType: 'invoice' | 'customs' | 'fiscal' | 'credit_note';
  documentId: string;
  event: 'issued' | 'cancelled';
  bookDate: string;
  invoiceDate: string;
  number: string;
  partnerName: string;
  partnerNui: string | null;
  net18: string; vat18: string; net8: string; vat8: string; net0: string; netExempt: string;
  totalNet: string; totalVat: string; nonDeductibleVat: string; total: string;
};
type Book = { rows: BookRow[]; totals: Omit<BookRow, 'documentType' | 'documentId' | 'event' | 'bookDate' | 'invoiceDate' | 'number' | 'partnerName' | 'partnerNui'> };
type VatPeriod = {
  business: { vatRegistered: boolean; vatRegisteredFrom: string | null; vatActive: boolean };
  period: { year: number; month: number; from: string; to: string; due: string };
  sales: Book;
  purchases: Book;
  summary: Record<
    'taxable18' | 'outputVat18' | 'taxable8' | 'outputVat8' | 'zeroRated' | 'exempt' | 'outputVat' | 'purchasesNet' |
    'inputVat18' | 'inputVat8' | 'importVat' | 'inputVat' | 'nonDeductibleVat' | 'carriedIn' | 'netVat' | 'payable' | 'credit', string>
    & { carriedInSource: 'declaration' | 'books' | 'none' };
  declaration: { id: string; changedSinceFiling: boolean } | null;
  ledgerCheck: { ok: boolean; accounts: { account: string; label: string; ledger: string; books: string; difference: string }[] };
};

const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];

/** Si parazgjedhje: muaji i kaluar, sepse deklarata bëhet deri më 20 të muajit pasues. */
function previousMonth() {
  const d = new Date();
  const m = d.getMonth(); // 0-11: muaji i kaluar si 1-12 është i njëjti numër
  return m === 0 ? { year: d.getFullYear() - 1, month: 12 } : { year: d.getFullYear(), month: m };
}

export default function VatPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [sel, setSel] = useState<{ year: number; month: number }>();
  const [data, setData] = useState<VatPeriod>();
  const [tab, setTab] = useState<'sales' | 'purchase'>('sales');
  const [error, setError] = useState<string>();

  // Data e sotme lexohet vetëm në shfletues, që serveri dhe klienti të japin të njëjtin HTML.
  useEffect(() => {
    // Lidhja nga paneli: ?year=2026&month=11
    const q = new URLSearchParams(window.location.search);
    const y = Number(q.get('year')), m = Number(q.get('month'));
    setSel(y && m >= 1 && m <= 12 ? { year: y, month: m } : previousMonth());
  }, []);

  const load = () => {
    if (!sel) return;
    setError(undefined);
    api<VatPeriod>(`/businesses/${businessId}/vat?year=${sel.year}&month=${sel.month}`).then(setData, (e) => setError(e.message));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [businessId, sel]);

  function shift(delta: number) {
    setSel((s) => {
      if (!s) return s;
      const i = s.year * 12 + (s.month - 1) + delta;
      return { year: Math.floor(i / 12), month: (i % 12) + 1 };
    });
  }

  const s = data?.summary;
  const book = tab === 'sales' ? data?.sales : data?.purchases;
  const csv = sel && `/api/businesses/${businessId}/vat/book.csv?year=${sel.year}&month=${sel.month}&book=${tab}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">TVSH</h1>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => shift(-1)} aria-label="Muaji i kaluar">←</button>
          <select className="input w-36" value={sel?.month ?? ''} aria-label="Muaji"
            onChange={(e) => setSel((x) => x && { ...x, month: Number(e.target.value) })}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <input className="input w-24" type="number" value={sel?.year ?? ''} aria-label="Viti"
            onChange={(e) => e.target.value.length === 4 && setSel((x) => x && { ...x, year: Number(e.target.value) })} />
          <button className="btn-secondary px-3" onClick={() => shift(1)} aria-label="Muaji pasues">→</button>
          <ExportButtons className="ml-2" path={sel ? `vat?year=${sel.year}&month=${sel.month}` : null} />
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {data && s && (
        <>
          {!data.business.vatActive && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              {data.business.vatRegistered && data.business.vatRegisteredFrom
                ? `Biznesi është në TVSH nga ${data.business.vatRegisteredFrom}. `
                : 'Biznesi nuk është i regjistruar për TVSH: nuk ka deklaratë TVSH-je, dhe '}
              {data.business.vatRegistered ? 'Para kësaj date ' : ''}TVSH-ja e blerjeve është pjesë e kostos.
              Librat më poshtë janë vetëm për informim.
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <div className="card">
              <h2 className="mb-3 text-sm font-medium text-slate-500">TVSH dalëse (shitjet)</h2>
              <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-sm">
                <dt className="text-slate-400" /><dd className="text-right text-xs text-slate-400">Baza</dd><dd className="text-right text-xs text-slate-400">TVSH</dd>
                <dt>18%</dt><dd className="num">{eur(s.taxable18)}</dd><dd className="num">{eur(s.outputVat18)}</dd>
                <dt>8%</dt><dd className="num">{eur(s.taxable8)}</dd><dd className="num">{eur(s.outputVat8)}</dd>
                <dt title="Furnizime me normë zero, me të drejtë zbritjeje (p.sh. eksporti)">0%</dt><dd className="num">{eur(s.zeroRated)}</dd><dd className="num">—</dd>
                <dt title="Furnizime të liruara nga TVSH, pa të drejtë zbritjeje">Të liruara</dt><dd className="num">{eur(s.exempt)}</dd><dd className="num">—</dd>
                <dt className="border-t border-slate-200 pt-1 font-medium">Gjithsej</dt><dd className="border-t border-slate-200 pt-1" />
                <dd className="num border-t border-slate-200 pt-1 font-medium">{eur(s.outputVat)}</dd>
              </dl>
            </div>
            <div className="card">
              <h2 className="mb-3 text-sm font-medium text-slate-500">TVSH hyrëse e zbritshme (blerjet)</h2>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                <dt>18%</dt><dd className="num">{eur(s.inputVat18)}</dd>
                <dt>8%</dt><dd className="num">{eur(s.inputVat8)}</dd>
                {Number(s.importVat) !== 0 && (<><dt className="pl-3 text-slate-500">prej saj në import</dt><dd className="num text-slate-500">{eur(s.importVat)}</dd></>)}
                <dt className="text-slate-500">Blerjet neto</dt><dd className="num text-slate-500">{eur(s.purchasesNet)}</dd>
                <dt className="border-t border-slate-200 pt-1 font-medium">Gjithsej</dt>
                <dd className="num border-t border-slate-200 pt-1 font-medium">{eur(s.inputVat)}</dd>
                {Number(s.nonDeductibleVat) !== 0 && (
                  <><dt className="text-amber-800" title="Biznes jashtë TVSH-së ose rreshta të shënuar pa zbritje: TVSH është në kosto">TVSH e pazbritshme (në kosto)</dt>
                    <dd className="num text-amber-800">{eur(s.nonDeductibleVat)}</dd></>
                )}
              </dl>
            </div>
            <div className={`card ${Number(s.payable) > 0 ? 'border-blue-200 bg-blue-50' : 'border-green-200 bg-green-50'}`}>
              <h2 className="mb-3 text-sm font-medium text-slate-500">{MONTHS[data.period.month - 1]} {data.period.year}</h2>
              <dl className="mb-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-sm text-slate-600">
                <dt>TVSH dalëse − e zbritshme</dt><dd className="num">{eur((Number(s.outputVat) - Number(s.inputVat)).toFixed(2))}</dd>
                <dt title={s.carriedInSource === 'declaration' ? 'Nga deklarata e dorëzuar e muajit të kaluar' : s.carriedInSource === 'books' ? 'E llogaritur nga librat e muajve të mëparshëm (pa deklaratë të shënuar)' : undefined}>
                  − teprica e bartur{s.carriedInSource === 'declaration' ? ' (nga deklarata)' : s.carriedInSource === 'books' ? ' (nga librat)' : ''}
                </dt><dd className="num">{eur(s.carriedIn)}</dd>
              </dl>
              {Number(s.payable) > 0 ? (
                <>
                  <p className="text-sm text-slate-600">TVSH për pagesë</p>
                  <p className="text-3xl font-semibold tabular-nums">{eur(s.payable)} €</p>
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-600">Tepricë e TVSH-së (kredi që bartet ose kërkohet të kthehet)</p>
                  <p className="text-3xl font-semibold tabular-nums">{eur(s.credit)} €</p>
                </>
              )}
              <p className="mt-3 text-sm text-slate-600">Afati i deklarimit dhe pagesës: <span className="font-medium tabular-nums">{data.period.due}</span></p>
            </div>
          </div>

          {(data.business.vatActive || data.declaration) && sel && (
            <DeclarationBox businessId={businessId} kind="vat" year={sel.year} month={sel.month} credit={s.credit}
              changedSinceFiling={data.declaration?.changedSinceFiling} onChange={load} />
          )}

          {sel && <EdiPanel businessId={businessId} year={sel.year} month={sel.month} />}

          <div className={`card py-4 text-sm ${data.ledgerCheck.ok ? '' : 'border-amber-300 bg-amber-50'}`}>
            {data.ledgerCheck.ok ? (
              <p className="text-green-800">✓ Librat e TVSH-së përputhen me lëvizjen e llogarive 2200 dhe 1400 në librin kryesor.</p>
            ) : (
              <>
                <p className="mb-2 font-medium text-amber-900">
                  Librat nuk përputhen me librin kryesor. Ka regjistrime TVSH-je pa faturë (p.sh. TVSH në import e regjistruar me dorë në vend të deklaratës doganore, ose korrigjime):
                  kontrolloji para deklarimit.
                </p>
                <table className="text-sm">
                  <thead><tr className="text-slate-500"><th className="pr-6 text-left font-medium">Llogaria</th><th className="pr-6 text-right font-medium">Libri kryesor</th><th className="pr-6 text-right font-medium">Librat e TVSH-së</th><th className="text-right font-medium">Diferenca</th></tr></thead>
                  <tbody>
                    {data.ledgerCheck.accounts.map((a) => (
                      <tr key={a.account}>
                        <td className="pr-6">{a.label}</td>
                        <td className="num pr-6">{eur(a.ledger)}</td>
                        <td className="num pr-6">{eur(a.books)}</td>
                        <td className={`num ${Number(a.difference) ? 'font-medium text-amber-900' : ''}`}>{eur(a.difference)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Link className="mt-2 inline-block text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>Shih regjistrimet</Link>
              </>
            )}
          </div>

          <div className="card overflow-x-auto p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
              {(['sales', 'purchase'] as const).map((k) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`rounded-md px-3 py-1.5 text-sm ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {k === 'sales' ? `Libri i shitjeve (${data.sales.rows.length})` : `Libri i blerjeve (${data.purchases.rows.length})`}
                </button>
              ))}
              <span className="flex-1" />
              {csv && <a className="btn-secondary" href={csv}>Shkarko CSV (Excel)</a>}
            </div>
            <table className="table min-w-[1000px]">
              <thead>
                <tr>
                  <th className="w-24">Data</th>
                  <th className="w-36">Nr. i dokumentit</th>
                  <th>{tab === 'sales' ? 'Blerësi' : 'Shitësi'}</th>
                  <th className="w-28">NUI</th>
                  <th className="num">Baza 18%</th>
                  <th className="num">TVSH 18%</th>
                  <th className="num">Baza 8%</th>
                  <th className="num">TVSH 8%</th>
                  <th className="num">Baza 0%</th>
                  <th className="num">Të liruara</th>
                  <th className="num">Totali</th>
                </tr>
              </thead>
              <tbody>
                {book?.rows.map((r) => (
                  <tr key={`${r.documentId}-${r.event}`} className={r.event === 'cancelled' ? 'text-red-700' : ''}>
                    <td className="tabular-nums">{r.bookDate}</td>
                    <td className="tabular-nums">
                      <Link className="hover:underline" href={r.documentType === 'customs' ? `/b/${businessId}/imports` : r.documentType === 'fiscal' ? `/b/${businessId}/fiscal?tab=daily&date=${r.documentId}` : r.documentType === 'credit_note' ? `/b/${businessId}/credit-notes/${r.documentId}` : `/b/${businessId}/invoices/${r.documentId}`}>{r.number}</Link>
                      {r.documentType === 'customs' && <span className="ml-1 rounded bg-violet-50 px-1.5 py-0.5 text-xs text-violet-800">DUD</span>}
                      {r.documentType === 'credit_note' && <span className="ml-1 rounded bg-orange-50 px-1.5 py-0.5 text-xs text-orange-800" title="Notë krediti: ul shitjen dhe TVSH-në">NK</span>}
                      {r.event === 'cancelled' && <span className="ml-1 text-xs">(anulim i {r.invoiceDate})</span>}
                    </td>
                    <td>{r.partnerName}</td>
                    <td className="tabular-nums">{r.partnerNui ?? '—'}</td>
                    <td className="num">{eur(r.net18)}</td>
                    <td className="num">{eur(r.vat18)}</td>
                    <td className="num">{eur(r.net8)}</td>
                    <td className="num">{eur(r.vat8)}</td>
                    <td className="num">{eur(r.net0)}</td>
                    <td className="num">{eur(r.netExempt)}</td>
                    <td className="num font-medium">
                      {eur(r.total)}
                      {Number(r.nonDeductibleVat) !== 0 && <span className="block text-xs font-normal text-amber-700" title="TVSH që nuk zbritet">pa zbritje {eur(r.nonDeductibleVat)}</span>}
                    </td>
                  </tr>
                ))}
                {book?.rows.length === 0 && <tr><td colSpan={11} className="text-center text-slate-500">Nuk ka fatura në këtë muaj.</td></tr>}
              </tbody>
              {book && book.rows.length > 0 && (
                <tfoot>
                  <tr className="font-semibold">
                    <td className="px-3 py-2" colSpan={4}>Gjithsej</td>
                    <td className="num px-3 py-2">{eur(book.totals.net18)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.vat18)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.net8)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.vat8)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.net0)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.netExempt)}</td>
                    <td className="num px-3 py-2">{eur(book.totals.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <p className="text-xs text-slate-500">
            Fatura hyn në muajin e lëshimit. Fatura e anuluar në një muaj të mëvonshëm del me minus në muajin e anulimit,
            kështu muajt e deklaruar nuk ndryshojnë. Nota e kreditit (NK: kthim malli ose zbritje pas faturës) ul shitjen dhe TVSH-në dalëse,
            ndërsa ajo e furnitorit blerjen dhe TVSH-në e zbritshme, në muajin e datës së notës. Teprica e muajit bartet në muajin pasues:
            nga deklarata e dorëzuar kur është shënuar, përndryshe nga librat; kur kërkohet rimbursim, nuk bartet. CSV-ja ka kolonat e zakonshme të librave; për EDI-në përdorni skedarët e seksionit "Për EDI-në e ATK-së".
          </p>
        </>
      )}
    </div>
  );
}
