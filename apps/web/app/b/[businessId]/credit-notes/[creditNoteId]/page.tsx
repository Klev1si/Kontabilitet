'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useBusiness } from '@/components/business-context';
import { api, eur, qty } from '@/lib/api';
import { CREDIT_NOTE_STATUS, type CreditNote } from '@/lib/credit-notes';
import { DocumentEmail } from '@/components/document-email';

const minus = (v: string | number) => (Number(v) ? `−${eur(v)}` : eur(0));
const validated = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));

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
  const hasExtra = n.lines.some((l) => Number(l.extraDiscountPercent) > 0);
  const sgn = n.returnGoods ? -1 : 1;
  const sum = (k: 'discount' | 'extraDiscount') => n.lines.reduce((a, l) => a + Number(l[k]), 0);
  const qtySum = n.lines.reduce((a, l) => a + Number(l.quantity), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/${purchase ? 'purchase-credit-notes' : 'credit-notes'}`}>← Kthimet</Link>
        <span className="flex-1" />
        {n.status === 'issued' && can('invoices.issue') && (
          <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>{purchase ? 'Anulo dokumentin' : 'Anulo notën'}</button>
        )}
        <a className="btn-secondary" href={`/api/businesses/${businessId}/credit-notes/${n.id}/pdf`} target="_blank" rel="noreferrer">Hap PDF-në</a>
        <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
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
            <h1 className="text-2xl font-semibold">{n.title} nr. {n.documentNumber}</h1>
            <span className={`mt-2 inline-block rounded px-2 py-0.5 text-xs ${st.cls} ${n.status === 'issued' ? 'print:hidden' : ''}`}>{st.label}</span>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
            {n.supplierNumber && <><dt className="text-slate-500">Nr. i notës së furnitorit</dt><dd className="tabular-nums">{n.supplierNumber}</dd></>}
            <dt className="text-slate-500">Data</dt><dd className="tabular-nums">{n.issueDate}</dd>
            <dt className="text-slate-500">Data e validimit</dt><dd className="tabular-nums">{validated(n.createdAt)}</dd>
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

        <div className="overflow-x-auto">
        <table className="table text-sm">
          <thead>
            <tr>
              <th className="w-8">Nr</th>
              <th className="w-20">Shifra</th>
              <th>Përshkrimi</th>
              <th className="w-24 num">Sasia</th>
              <th className="w-20 num">Çmimi</th>
              {hasDiscount && <><th className="w-14 num">Rab %</th><th className="w-20 num">Rab €</th></>}
              {hasExtra && <><th className="w-16 num">Ekstra rab. %</th><th className="w-20 num">Vlera e ekstra rab.</th></>}
              <th className="w-20 num">Kosto</th>
              <th className="w-24 num">Vlera pa TVSH</th>
              <th className="w-14 num">TVSH %</th>
              <th className="w-20 num">TVSH €</th>
              <th className="w-24 num">Vlera me TVSH</th>
            </tr>
          </thead>
          <tbody>
            {n.lines.map((l) => (
              <tr key={l.id}>
                <td className="tabular-nums text-slate-500">{l.lineNo}</td>
                <td className="tabular-nums">{l.itemCode ?? ''}</td>
                <td>
                  {l.description}
                  <div className="text-xs text-slate-500 print:hidden">{l.accountCode} · {l.accountName}</div>
                </td>
                <td className="num">{qty(sgn * Number(l.quantity))} {l.unit}</td>
                <td className="num">{eur(l.unitPrice)}</td>
                {hasDiscount && <><td className="num">{qty(l.discountPercent, 2)}</td><td className="num">{minus(l.discount)}</td></>}
                {hasExtra && <><td className="num">{qty(l.extraDiscountPercent, 2)}</td><td className="num">{minus(l.extraDiscount)}</td></>}
                <td className="num">{eur(l.unitCost)}</td>
                <td className="num">{minus(l.net)}</td>
                <td className="num">{l.vatExempt ? 'Liruar' : qty(l.vatRate, 2)}</td>
                <td className="num">{minus(l.vat)}</td>
                <td className="num">{minus(l.total)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <td colSpan={3}>Totalet</td>
              <td className="num">{qty(sgn * qtySum)}</td>
              <td />
              {hasDiscount && <><td /><td className="num">{minus(sum('discount'))}</td></>}
              {hasExtra && <><td /><td className="num">{minus(sum('extraDiscount'))}</td></>}
              <td />
              <td className="num">{minus(n.subtotal)}</td>
              <td />
              <td className="num">{minus(n.vatTotal)}</td>
              <td className="num">{minus(n.total)}</td>
            </tr>
          </tbody>
        </table>
        </div>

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

        <section className="grid grid-cols-3 items-end gap-6 pt-6 text-sm">
          <div>
            <p>Kalkuloi</p>
            <p className="mt-2 text-slate-600">{n.createdByName ?? ''}</p>
            <div className="mt-6 border-t border-slate-800" />
          </div>
          <p className="text-center text-xs text-slate-400">V.V.</p>
          <div className="text-right">
            <p>Kontrolloi</p>
            <div className="mt-12 border-t border-slate-800" />
          </div>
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

      <DocumentEmail base={`/businesses/${businessId}/credit-notes/${n.id}`} partnerEmail={n.partner.email ?? null}
        canSend={n.status === 'issued' && can('invoices.issue')} xml={!purchase && n.status === 'issued'} showPdf={false} heading={`${n.title} me email`} sendLabel="Dërgo dokumentin"
        placeholder={purchase ? 'email@furnitori.com' : 'email@klienti.com'} defaultMessage={`Ju dërgojmë bashkëngjitur dokumentin “${n.title}” për faturën ${n.invoice.number}.`} />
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
