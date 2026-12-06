'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useBusiness } from '@/components/business-context';
import { api, eur, qty } from '@/lib/api';
import { CREDIT_NOTE_STATUS, type CreditNote } from '@/lib/credit-notes';

export default function CreditNotePage() {
  const { businessId, creditNoteId } = useParams<{ businessId: string; creditNoteId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const [n, setN] = useState<CreditNote>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelDate, setCancelDate] = useState('');

  const load = useCallback(
    () => api<CreditNote>(`/businesses/${businessId}/credit-notes/${creditNoteId}`).then(setN, (e) => setError(e.message)),
    [businessId, creditNoteId],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!n) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;

  async function cancel() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/credit-notes/${creditNoteId}/cancel`, { method: 'POST', json: cancelDate ? { date: cancelDate } : {} });
      setCancelling(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const st = CREDIT_NOTE_STATUS[n.status];
  const purchase = n.kind === 'purchase';
  const us = business ? { name: business.name, nui: business.nui, vatNumber: business.vatNumber, address: business.address, city: business.municipality } : undefined;
  const hasDiscount = n.lines.some((l) => Number(l.discountPercent) > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/${purchase ? 'purchase-credit-notes' : 'credit-notes'}`}>← Kthimet</Link>
        <span className="flex-1" />
        {n.status === 'issued' && can('invoices.issue') && (
          <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>Anulo notën</button>
        )}
        <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}

      {cancelling && (
        <div className="card flex flex-wrap items-end gap-3 border-amber-300 bg-amber-50 print:hidden">
          <p className="w-full text-sm text-amber-900">
            Anulimi bën storno të regjistrimit, heq uljen e borxhit të faturës dhe (nëse malli u kthye) {purchase ? 'e rikthen në magazinë' : 'e nxjerr sërish nga magazina'}.
            TVSH rikthehet në muajin e datës së anulimit. Numri i notës nuk ripërdoret.
          </p>
          <div className="w-44">
            <label className="label" htmlFor="cdate">Data e anulimit</label>
            <input id="cdate" className="input" type="date" min={n.issueDate} value={cancelDate} onChange={(e) => setCancelDate(e.target.value)} />
          </div>
          <button className="btn bg-red-700 hover:bg-red-800" disabled={busy} onClick={cancel}>Konfirmo anulimin</button>
        </div>
      )}

      <article className="card space-y-8 print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap justify-between gap-6">
          <div>
            <h1 className="text-2xl font-semibold">{purchase ? 'Notë krediti e furnitorit' : 'Notë krediti'} nr. {n.number}</h1>
            <span className={`mt-2 inline-block rounded px-2 py-0.5 text-xs ${st.cls} ${n.status === 'issued' ? 'print:hidden' : ''}`}>{st.label}</span>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Data</dt><dd className="tabular-nums">{n.issueDate}</dd>
            <dt className="text-slate-500">Për faturën nr.</dt>
            <dd className="tabular-nums"><Link className="text-blue-700 hover:underline print:text-inherit print:no-underline" href={`/b/${businessId}/invoices/${n.invoice.id}`}>{n.invoice.number}</Link></dd>
            <dt className="text-slate-500">Data e faturës</dt><dd className="tabular-nums">{n.invoice.issueDate}</dd>
          </dl>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <Party title={purchase ? 'Furnitori' : 'Shitësi'} p={purchase ? n.partner : us} />
          <Party title="Blerësi" p={purchase ? us : n.partner} />
        </section>

        <p className="text-sm"><span className="text-slate-500">Arsyeja:</span> {n.returnGoods ? 'Kthim malli' : 'Zbritje / korrigjim çmimi'} — {n.reason}</p>

        <table className="table">
          <thead>
            <tr>
              <th className="w-10">#</th>
              <th>Përshkrimi</th>
              <th className="w-24 num">Sasia</th>
              <th className="w-28 num">Çmimi</th>
              {hasDiscount && <th className="w-20 num">Zbr. %</th>}
              <th className="w-16 num">TVSH</th>
              <th className="w-28 num">Neto</th>
              <th className="w-28 num">TVSH e korrigjuar</th>
              <th className="w-28 num">Totali</th>
            </tr>
          </thead>
          <tbody>
            {n.lines.map((l) => (
              <tr key={l.id}>
                <td className="tabular-nums text-slate-500">{l.lineNo}</td>
                <td>
                  {l.description}
                  <div className="text-xs text-slate-500 print:hidden">{l.accountCode} · {l.accountName}{purchase && l.itemCode ? ` · ${l.itemCode}` : ''}</div>
                </td>
                <td className="num">{qty(l.quantity)} {l.unit}</td>
                <td className="num">{eur(l.unitPrice)}</td>
                {hasDiscount && <td className="num">{Number(l.discountPercent) ? qty(l.discountPercent, 2) : ''}</td>}
                <td className="num">{qty(l.vatRate, 2)}%</td>
                <td className="num">−{eur(l.net)}</td>
                <td className="num">−{eur(l.vat)}</td>
                <td className="num">−{eur(l.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="flex flex-wrap justify-between gap-6">
          <table className="text-sm">
            <thead>
              <tr className="text-slate-500"><th className="pr-6 text-left font-medium">Norma e TVSH-së</th><th className="pr-6 text-right font-medium">Baza</th><th className="text-right font-medium">TVSH</th></tr>
            </thead>
            <tbody>
              {n.vatBreakdown.map((v) => (
                <tr key={v.rate}><td className="pr-6">{v.rate}%</td><td className="num pr-6">−{eur(v.net)}</td><td className="num">−{eur(v.vat)}</td></tr>
              ))}
            </tbody>
          </table>
          <dl className="grid min-w-64 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-slate-500">Neto</dt><dd className="num">−{eur(n.subtotal)}</dd>
            <dt className="text-slate-500">TVSH</dt><dd className="num">−{eur(n.vatTotal)}</dd>
            <dt className="border-t border-slate-300 pt-1 text-base font-semibold">Totali i kredituar (€)</dt>
            <dd className="num border-t border-slate-300 pt-1 text-base font-semibold">−{eur(n.total)}</dd>
          </dl>
        </section>

        <section className="rounded-md border border-slate-200 p-3 text-sm print:hidden">
          <ul className="space-y-0.5 text-slate-700">
            <li>Ul borxhin e faturës {n.invoice.number}: <span className="tabular-nums">{eur(n.applied)} €</span></li>
            {Number(n.refund) > 0 && (
              <li className="text-amber-800">
                {purchase ? 'Furnitori na kthen (llogaria 1210)' : 'Për t’i kthyer klientit (llogaria 2120)'}: <span className="tabular-nums">{eur(n.refund)} €</span> —{' '}
                {can('cash.manage') && <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/cash`}>{purchase ? 'arkëto me mandat arke' : 'paguaj me mandat arke'}</Link>}
                {can('cash.manage') && can('bank.manage') && ' ose '}
                {can('bank.manage') && <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/bank`}>{purchase ? 'përputh hyrjen te Banka' : 'përputh daljen te Banka'}</Link>}
                {' '}në llogarinë {purchase ? '1210' : '2120'}.
              </li>
            )}
            {n.stockDocument && (
              <li>
                {purchase ? `Malli doli nga magazina “${n.stockDocument.warehouseName}”` : `Malli u kthye në magazinën “${n.stockDocument.warehouseName}”`}:{' '}
                <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/inventory/${n.stockDocument.id}`}>{n.stockDocument.number}</Link>
                {n.stockDocument.status === 'cancelled' && ' (anuluar)'}
              </li>
            )}
            <li className="text-xs text-slate-500">
              Regjistrimi kontabël: <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>shih te regjistrimet</Link>
              {n.cancelledAt && <> · anuluar më {n.cancelledAt.slice(0, 10)} me storno</>}
            </li>
          </ul>
        </section>
      </article>
    </div>
  );
}

function Party({ title, p }: { title: string; p?: { name: string; nui?: string | null; vatNumber?: string | null; address?: string | null; city?: string | null } }) {
  return (
    <div className="text-sm">
      <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{title}</h2>
      {p && (
        <>
          <p className="font-semibold">{p.name}</p>
          {(p.address || p.city) && <p>{[p.address, p.city].filter(Boolean).join(', ')}</p>}
          {p.nui && <p>NUI: {p.nui}</p>}
          {p.vatNumber && <p>Nr. TVSH: {p.vatNumber}</p>}
        </>
      )}
    </div>
  );
}
