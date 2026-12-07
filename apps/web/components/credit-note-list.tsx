'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, eur } from '@/lib/api';
import { CREDIT_NOTE_STATUS, type CreditNoteStatus, type CreditNoteSummary } from '@/lib/credit-notes';

const TEXT = {
  sales: {
    title: 'Kthimet nga blerësit (nota krediti)',
    intro: 'Kthimi i mallit ose zbritja pas faturës bëhet me notë krediti për faturën origjinale. Nota ul shitjen dhe TVSH-në në muajin kur lëshohet dhe ul borxhin e klientit. Për të lëshuar një notë, hap faturën e shitjes dhe zgjidh “Kthim / notë krediti”.',
    invoices: 'sales', invoicesLabel: 'Faturat e shitjes', partner: 'Klienti', refund: 'për kthim parash',
  },
  purchase: {
    title: 'Kthimet te furnitorët (nota krediti)',
    intro: 'Kur i kthen mallin furnitorit ose ai jep zbritje pas faturës, regjistro notën e tij të kreditit te fatura e blerjes. Nota ul koston dhe TVSH-në e zbritshme në muajin e notës dhe ul borxhin ndaj furnitorit. Hap faturën e blerjes dhe zgjidh “Notë krediti nga furnitori”.',
    invoices: 'purchases', invoicesLabel: 'Faturat e blerjes', partner: 'Furnitori', refund: 'furnitori na kthen',
  },
} as const;

export function CreditNoteList({ kind }: { kind: 'sales' | 'purchase' }) {
  const t = TEXT[kind];
  const { businessId } = useParams<{ businessId: string }>();
  const [rows, setRows] = useState<CreditNoteSummary[]>();
  const [status, setStatus] = useState<CreditNoteStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    const q = new URLSearchParams({ kind });
    if (status) q.set('status', status);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    api<CreditNoteSummary[]>(`/businesses/${businessId}/credit-notes?${q}`).then(setRows, (e) => setError(e.message));
  }, [businessId, kind, status, from, to]);

  const totals = useMemo(() => {
    const issued = (rows ?? []).filter((r) => r.status === 'issued');
    const sum = (k: 'subtotal' | 'vatTotal' | 'total' | 'refund') => issued.reduce((s, r) => s + Math.round(Number(r[k]) * 100), 0) / 100;
    return { count: issued.length, subtotal: sum('subtotal'), vat: sum('vatTotal'), total: sum('total'), refund: sum('refund') };
  }, [rows]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t.title}</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">{t.intro}</p>
        </div>
        <Link className="btn-secondary" href={`/b/${businessId}/${t.invoices}`}>{t.invoicesLabel} →</Link>
      </div>

      <div className="card flex flex-wrap items-end gap-3 py-4">
        <div className="w-40">
          <label className="label" htmlFor="status">Statusi</label>
          <select id="status" className="input" value={status} onChange={(e) => setStatus(e.target.value as CreditNoteStatus | '')}>
            <option value="">Të gjitha</option>
            <option value="issued">Lëshuar</option>
            <option value="cancelled">Anuluar</option>
          </select>
        </div>
        <div className="w-44">
          <label className="label" htmlFor="from">Nga data</label>
          <input id="from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-44">
          <label className="label" htmlFor="to">Deri më</label>
          <input id="to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <p className="ml-auto text-sm text-slate-500">
          Të lëshuara: <span className="font-medium text-slate-800">{totals.count}</span> · Neto {eur(totals.subtotal)} · TVSH {eur(totals.vat)} ·{' '}
          <span className="font-medium text-slate-800">Totali {eur(totals.total)} €</span>
          {totals.refund > 0 && <> · <span className="text-amber-800">{t.refund} {eur(totals.refund)} €</span></>}
        </p>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-32">Nr.</th>
              <th className="w-28">Data</th>
              <th className="w-28">Fatura</th>
              <th>{t.partner}</th>
              <th>Arsyeja</th>
              <th className="w-24">Statusi</th>
              <th className="w-24 num">Neto</th>
              <th className="w-24 num">TVSH</th>
              <th className="w-28 num">Totali</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id} className={`hover:bg-slate-50 ${r.status === 'cancelled' ? 'text-slate-400' : ''}`}>
                <td className="tabular-nums">
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/credit-notes/${r.id}`}>{r.ownNumber ?? r.number}</Link>
                  {r.ownNumber && r.number !== r.ownNumber && <div className="text-xs text-slate-500">furnitori: {r.number}</div>}
                </td>
                <td className="tabular-nums">{r.issueDate}</td>
                <td className="tabular-nums"><Link className="hover:underline" href={`/b/${businessId}/invoices/${r.invoiceId}`}>{r.invoiceNumber}</Link></td>
                <td>{r.partnerName}</td>
                <td>
                  <span className="mr-1 rounded bg-orange-50 px-1.5 py-0.5 text-xs text-orange-800">{r.returnGoods ? 'Kthim malli' : 'Zbritje'}</span>
                  {r.reason}
                </td>
                <td><span className={`rounded px-2 py-0.5 text-xs ${CREDIT_NOTE_STATUS[r.status].cls}`}>{CREDIT_NOTE_STATUS[r.status].label}</span></td>
                <td className="num">{eur(r.subtotal)}</td>
                <td className="num">{eur(r.vatTotal)}</td>
                <td className="num font-medium">{eur(r.total)}</td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={9} className="text-center text-slate-500">Nuk ka nota krediti për këtë filtër.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
