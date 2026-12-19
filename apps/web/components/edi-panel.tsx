'use client';

import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';

type Column = { key: string; label: string };
type EdiRow = { date: string; number: string; partnerName: string; nui: string; vatNumber: string; source: string; event: string; boxes: Record<string, string> };
type EdiBook = { columns: Column[]; rows: EdiRow[]; totals: Record<string, string> };
type Edi = { sales: EdiBook; purchases: EdiBook; form: { boxes: Record<string, string> }; warnings: string[] };

/** Kutitë kryesore të formularit TV, me etiketë të shkurtër. */
const FORM: { title: string; rows: [string, string?, string?][] }[] = [
  { title: 'Shitjet', rows: [['Të liruara pa kreditim', '9'], ['Të liruara me kreditim', '10'], ['Eksporti', '11'], ['18%', '12', '13'], ['8%', '14', '15'], ['NK e pranuar 18% / 8%', '16', '17'], ['TVSH e llogaritur', undefined, '30']] },
  { title: 'Blerjet', rows: [['Pa TVSH / investive', '31', '32'], ['TVSH e pazbritshme', '33', '34'], ['Importet 18%', '35', '36'], ['Vendore 18%', '43', '44'], ['Vendore 8%', '45', '46'], ['Investive 18%', '47', '48'], ['NK e lëshuar 18%', '53', '54'], ['TVSH e zbritshme', undefined, '67']] },
  { title: 'Llogaritja', rows: [['Teprica e bartur', undefined, '68'], ['Teprica (67+68−30)', undefined, '69'], ['Rimbursim i kërkuar', undefined, '70'], ['Bartet', undefined, '71'], ['Për pagesë', undefined, '72']] },
];

const fmtDate = (d: string) => d.split('-').reverse().join('.');

/**
 * Librat dhe formulari i TVSH-së sipas kutive të ATK-së, me skedarët për ngarkim në EDI.
 * Vendosja ndryshon nga librat në ekran vetëm te notat e kreditit (kalojnë te libri tjetër), eksportet dhe blerjet investive.
 */
export function EdiPanel({ businessId, year, month }: { businessId: string; year: number; month: number }) {
  const [data, setData] = useState<Edi>();
  const [error, setError] = useState<string>();
  const [show, setShow] = useState<'form' | 'sales' | 'purchase'>('form');

  useEffect(() => {
    setData(undefined);
    api<Edi>(`/businesses/${businessId}/vat/edi?year=${year}&month=${month}`).then(setData, (e) => setError(e.message));
  }, [businessId, year, month]);

  const file = (book: 'sales' | 'purchase', format: 'xlsx' | 'csv') => `/api/businesses/${businessId}/vat/edi/book?year=${year}&month=${month}&book=${book}&format=${format}`;
  const form = (format: 'xlsx' | 'pdf') => `/api/businesses/${businessId}/exports/vat-form?year=${year}&month=${month}&format=${format}`;
  const b = data?.form.boxes ?? {};
  const book = show === 'sales' ? data?.sales : show === 'purchase' ? data?.purchases : undefined;
  const used = book ? book.columns.filter((c) => book.rows.some((r) => Number(r.boxes[c.key] ?? 0) !== 0)) : [];

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-2 font-medium">Për EDI-në e ATK-së</h2>
        {(['form', 'sales', 'purchase'] as const).map((k) => (
          <button key={k} onClick={() => setShow(k)} className={`rounded-md px-3 py-1.5 text-sm ${show === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {k === 'form' ? 'Formulari TV' : k === 'sales' ? 'Libri i shitjes' : 'Libri i blerjes'}
          </button>
        ))}
        <span className="flex-1" />
        <a className="btn-secondary" href={file('sales', 'xlsx')}>Libri i shitjes (Excel)</a>
        <a className="btn-secondary" href={file('purchase', 'xlsx')}>Libri i blerjes (Excel)</a>
        <a className="btn-secondary" href={form('pdf')}>Formulari TV (PDF)</a>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {data && data.warnings.length > 0 && (
        <ul className="list-disc space-y-1 rounded-md bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900">
          {data.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {data && show === 'form' && (
        <div className="grid gap-4 lg:grid-cols-3">
          {FORM.map((sec) => (
            <table key={sec.title} className="text-sm">
              <thead><tr><th colSpan={5} className="pb-1 text-left font-medium text-slate-500">{sec.title}</th></tr></thead>
              <tbody>
                {sec.rows.map(([label, base, vat]) => (
                  <tr key={label} className={vat && ['30', '67', '72'].includes(vat) ? 'font-semibold' : ''}>
                    <td className="py-0.5 pr-2">{label}</td>
                    <td className="py-0.5 text-xs text-slate-400">{base && `[${base}]`}</td>
                    <td className="num py-0.5 pr-2">{base && eur(b[base])}</td>
                    <td className="py-0.5 text-xs text-slate-400">{vat && `[${vat}]`}</td>
                    <td className="num py-0.5">{vat && eur(b[vat])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      )}
      {book && (
        <div className="overflow-x-auto">
          <table className="table min-w-[900px]">
            <thead>
              <tr>
                <th className="w-24">Data</th><th>Nr. i faturës</th><th>Emri</th><th className="w-28">NUI/NF</th>
                {used.map((c) => <th key={c.key} className="num" title={c.label}>[{c.key}]</th>)}
              </tr>
            </thead>
            <tbody>
              {book.rows.map((r, i) => (
                <tr key={`${r.number}-${r.source}-${r.event}-${i}`} className={r.event === 'cancelled' ? 'text-red-700' : ''}>
                  <td className="tabular-nums">{fmtDate(r.date)}</td><td className="tabular-nums">{r.number}</td><td>{r.partnerName}</td><td className="tabular-nums">{r.nui || '—'}</td>
                  {used.map((c) => <td key={c.key} className="num">{eur(r.boxes[c.key] ?? 0)}</td>)}
                </tr>
              ))}
            </tbody>
            {used.length > 0 && (
              <tfoot>
                <tr className="font-semibold"><td colSpan={4} className="px-3 py-2">Gjithsej</td>{used.map((c) => <td key={c.key} className="num px-3 py-2">{eur(book.totals[c.key] ?? 0)}</td>)}</tr>
              </tfoot>
            )}
          </table>
          {used.length === 0 && <p className="mt-2 text-sm text-slate-500">Libër i zbrazët: skedari ka një rresht me kodin 0.</p>}
        </div>
      )}
      <p className="text-xs text-slate-500">
        Renditja e kutive sipas udhëzuesve të ATK-së për Librin e Shitjes dhe të Blerjes. Kodet e veçanta në vend të NUI-së: 1 kuponët fiskalë të ditës,
        2 shërbime jashtë Kosovës, 3 eksport, 8 import (doganë), 11 shpenzime jashtë, 0 libër i zbrazët. Nota kreditore që lëshojmë shkon te blerjet [53]/[55],
        ajo që marrim te shitjet [16]/[18]. Blerjet në llogaritë 16xx janë investive. Para ngarkimit krahasoni kokën e skedarit me shabllonin aktual në EDI.
      </p>
    </div>
  );
}
