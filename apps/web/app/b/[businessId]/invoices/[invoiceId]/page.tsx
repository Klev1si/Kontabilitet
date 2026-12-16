'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, COUPON_STATUS, COUPON_TYPE, eur, FISCAL_STATUS, INVOICE_STATUS, PAYMENT_METHOD, qty, type Invoice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { InvoiceForm } from '@/components/invoice-form';

export default function InvoicePage() {
  const { businessId, invoiceId } = useParams<{ businessId: string; invoiceId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const [inv, setInv] = useState<Invoice>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelDate, setCancelDate] = useState('');
  const [busy, setBusy] = useState(false);

  const url = `/businesses/${businessId}/invoices/${invoiceId}`;
  const load = useCallback(() => api<Invoice>(url).then(setInv, (e) => setError(e.message)), [url]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!inv) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;

  const isSale = inv.kind === 'sale';
  const back = `/b/${businessId}/invoices?kind=${inv.kind}`;

  if (editing) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Ndrysho draftin</h1>
          <button className="btn-secondary" onClick={() => setEditing(false)}>Anulo ndryshimet</button>
        </div>
        <InvoiceForm businessId={businessId} kind={inv.kind} invoice={inv} onSaved={(saved) => { setInv(saved); setEditing(false); }} />
      </div>
    );
  }

  const byRate = new Map<string, { net: number; vat: number }>();
  for (const l of inv.lines) {
    const r = String(Number(l.vatRate));
    const cur = byRate.get(r) ?? { net: 0, vat: 0 };
    byRate.set(r, { net: cur.net + Number(l.net), vat: cur.vat + Number(l.vat) });
  }
  const seller = business;
  const partyBlock = (title: string, p: { name: string; nui?: string | null; vatNumber?: string | null; fiscalNumber?: string | null; address?: string | null; municipality?: string | null } | undefined) => (
    <div>
      <p className="text-xs uppercase tracking-wide text-slate-500">{title}</p>
      <p className="font-semibold">{p?.name}</p>
      {p?.nui && <p className="text-sm">NUI: {p.nui}</p>}
      {p?.fiscalNumber && <p className="text-sm">Nr. fiskal: {p.fiscalNumber}</p>}
      {p?.vatNumber && <p className="text-sm">Nr. TVSH: {p.vatNumber}</p>}
      {(p?.address || p?.municipality) && <p className="text-sm">{[p.address, p.municipality].filter(Boolean).join(', ')}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={back} className="text-sm text-blue-700 hover:underline">← Faturat</Link>
        <div className="flex flex-wrap gap-2">
          {inv.status === 'draft' && can('invoices.issue') && (
            <button className="btn" disabled={busy} onClick={() => run(async () => setInv(await api<Invoice>(`${url}/issue`, { method: 'POST' })))}>
              {isSale ? 'Lësho faturën' : 'Regjistro faturën'}
            </button>
          )}
          {inv.status === 'draft' && can('invoices.create') && (
            <>
              <button className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}>Ndrysho</button>
              <button className="btn-secondary" disabled={busy} onClick={() => run(async () => { await api(url, { method: 'DELETE' }); router.replace(back); })}>Fshi draftin</button>
            </>
          )}
          {inv.status === 'issued' && isSale && (inv.fiscalStatus === 'pending' || inv.fiscalStatus === 'failed') && can('invoices.issue') && (
            <button className="btn-secondary" disabled={busy} onClick={() => run(async () => setInv(await api<Invoice>(`${url}/fiscalize`, { method: 'POST' })))}>Fiskalizo</button>
          )}
          {inv.status === 'issued' && (inv.fiscalStatus !== 'fiscalized' || (!inv.isCreditNote && inv.coupons.some((c) => c.type === 'sale'))) && Number(inv.paid) === 0 && !inv.creditNotes.some((c) => c.status !== 'cancelled') && can('invoices.cancel') && (
            <button className="btn-secondary" disabled={busy} onClick={() => setCancelling((c) => !c)}>Anulo faturën</button>
          )}
          {inv.status === 'issued' && !inv.isCreditNote && Number(inv.balance) > 0 && can('payments.create') && (
            <Link className="btn" href={`/b/${businessId}/payments/new?kind=${isSale ? 'receipt' : 'disbursement'}&partnerId=${inv.partnerId}&invoiceId=${inv.id}`}>
              {isSale ? 'Regjistro arkëtimin' : 'Regjistro pagesën'}
            </Link>
          )}
          {inv.status === 'issued' && !inv.isCreditNote && Number(inv.grossTotal) > Number(inv.credited) && can('invoices.create') && (
            <Link className="btn-secondary" href={`/b/${businessId}/invoices/new?creditFor=${inv.id}`}>Faturë kreditore</Link>
          )}
          {inv.status !== 'draft' && <button className="btn-secondary" onClick={() => window.print()}>Printo</button>}
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}

      {cancelling && (
        <div className="card space-y-3 border-red-200 print:hidden">
          <p className="text-sm text-slate-700">
            Anulimi bën storno të regjistrimit kontabël. Fatura mbetet në regjistër me statusin “Anuluar”{isSale ? ' dhe numri i saj nuk ripërdoret' : ''}.
            {inv.coupons.some((c) => c.type === 'sale') && ' Për kuponin fiskal lëshohet dhe i dërgohet ATK-së kuponi i anulimit me arsyen që shkruan këtu.'}
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
            <div>
              <label className="label" htmlFor="reason">Arsyeja</label>
              <input className="input" id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="cdate">Data e stornos</label>
              <input className="input" id="cdate" type="date" value={cancelDate || inv.issueDate} onChange={(e) => setCancelDate(e.target.value)} />
            </div>
          </div>
          <button className="btn bg-red-700 hover:bg-red-800" disabled={busy || reason.trim().length < 3}
            onClick={() => run(async () => { setInv(await api<Invoice>(`${url}/cancel`, { method: 'POST', json: { reason, date: cancelDate || undefined } })); setCancelling(false); })}>
            Konfirmo anulimin
          </button>
        </div>
      )}

      {inv.status === 'cancelled' && (
        <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">Fatura u anulua{inv.cancelReason ? `: ${inv.cancelReason}` : ''}.</p>
      )}
      {isSale && inv.fiscalStatus === 'pending' && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 print:hidden">
          {inv.coupons.length === 0 ? (
            <>Fatura pret fiskalizimin. Regjistro pajisjen fiskale te faqja <Link className="underline" href={`/b/${businessId}/fiscal`}>Fiskalizimi</Link>, pastaj shtyp “Fiskalizo”.</>
          ) : (
            <>Kuponi u lëshua pa lidhje me ATK-në. Dërgohet automatikisht sapo lidhja të kthehet (afati: 48 orë).{inv.fiscalError ? ` ${inv.fiscalError}` : ''}</>
          )}
        </p>
      )}
      {isSale && inv.fiscalStatus === 'failed' && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">Fiskalizimi dështoi: {inv.fiscalError}. Provo sërish me “Fiskalizo”.</p>
      )}

      <article className="card space-y-6 print:border-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">
              {inv.isCreditNote ? 'Faturë kreditore' : isSale ? 'Faturë' : 'Faturë blerjeje'} {inv.number ? `nr. ${inv.number}` : '(draft)'}
            </h1>
            {inv.original && (
              <p className="text-sm text-slate-600">
                Korrigjon faturën{' '}
                <Link className="text-blue-700 hover:underline print:text-slate-900" href={`/b/${businessId}/invoices/${inv.original.id}`}>nr. {inv.original.number}</Link>
              </p>
            )}
            <p className="text-sm text-slate-600">Data: {inv.issueDate}{inv.dueDate ? ` · Afati i pagesës: ${inv.dueDate}` : ''}</p>
          </div>
          <div className="flex gap-2 print:hidden">
            <span className={`rounded px-2 py-0.5 text-xs ${INVOICE_STATUS[inv.status].cls}`}>{INVOICE_STATUS[inv.status].label}</span>
            {isSale && inv.fiscalStatus !== 'not_required' && (
              <span className={`rounded px-2 py-0.5 text-xs ${FISCAL_STATUS[inv.fiscalStatus].cls}`}>{FISCAL_STATUS[inv.fiscalStatus].label}</span>
            )}
          </div>
        </header>

        <div className="grid gap-6 sm:grid-cols-2">
          {isSale ? partyBlock('Shitësi', seller) : partyBlock('Furnitori', inv.partner)}
          {isSale ? partyBlock('Blerësi', inv.partner) : partyBlock('Blerësi', seller)}
        </div>

        <table className="table">
          <thead>
            <tr>
              <th className="w-10">#</th><th>Përshkrimi</th><th className="num w-24">Sasia</th><th className="num w-28">Çmimi</th>
              <th className="num w-20">Zbritja</th><th className="num w-16">TVSH</th><th className="num w-28">Neto</th><th className="num w-28">Totali</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l) => (
              <tr key={l.id}>
                <td className="tabular-nums">{l.lineNo}</td>
                <td>
                  {l.description}
                  {l.vatExemptionReason && <span className="block text-xs text-slate-500">TVSH 0%: {l.vatExemptionReason}</span>}
                  <span className="block text-xs text-slate-400 print:hidden">
                    {l.itemCode && <Link href={`/b/${businessId}/stock/items/${l.itemId}`} className="text-blue-700 hover:underline">{l.itemCode}</Link>}
                    {l.itemCode && ' · '}
                    {l.accountCode} · {l.accountName}{l.warehouseName ? ` · ${l.warehouseName}` : ''}{l.ediZeroCode ? ` · EDI [${l.ediZeroCode}]` : ''}
                  </span>
                </td>
                <td className="num">{qty(l.quantity)} {l.unit}</td>
                <td className="num">{eur(l.unitPrice)}</td>
                <td className="num">{Number(l.discountPct) ? `${Number(l.discountPct)}%` : ''}</td>
                <td className="num">{Number(l.vatRate)}%</td>
                <td className="num">{eur(l.net)}</td>
                <td className="num">{eur(l.gross)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-1 text-sm text-slate-600">
            {inv.notes && <p>{inv.notes}</p>}
            {inv.fiscalReference && <p>Nr. i transaksionit në ATK: <span className="font-mono">{inv.fiscalReference}</span></p>}
            {isSale && inv.coupons.length > 0 && <p>Pagesa: {PAYMENT_METHOD[inv.paymentMethod]}</p>}
            {inv.paperCouponNo && inv.paperSoldAt && (
              <p>Nga blloku letër: kuponi nr. {inv.paperCouponNo}, shitur më {new Date(inv.paperSoldAt).toLocaleString('sq-AL')}</p>
            )}
            {inv.journalEntryId && can('journal.read') && (
              <p className="print:hidden"><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>Shiko regjistrimet kontabël</Link></p>
            )}
          </div>
          <dl className="grid min-w-72 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            {[...byRate.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(([rate, v]) => (
              <div key={rate} className="contents text-slate-600">
                <dt>Baza {rate}% / TVSH</dt><dd className="num">{eur(v.net)} / {eur(v.vat)}</dd>
              </div>
            ))}
            <dt className="border-t border-slate-200 pt-1">Neto</dt><dd className="num border-t border-slate-200 pt-1">{eur(inv.netTotal)}</dd>
            <dt>TVSH</dt><dd className="num">{eur(inv.vatTotal)}</dd>
            <dt className="text-base font-semibold">{inv.isCreditNote ? 'Totali i kredituar' : 'Totali për pagesë'}</dt><dd className="num text-base font-semibold">{eur(inv.grossTotal)} €</dd>
          </dl>
        </div>
      </article>

      {inv.coupons.length > 0 && (
        <div className="card space-y-2 print:hidden">
          <h2 className="font-semibold">Kuponët fiskalë</h2>
          <table className="table">
            <thead>
              <tr><th className="w-16">Nr.</th><th>Lloji</th><th>Koha</th><th>Gjendja</th><th>Nr. transaksionit (ATK)</th><th /></tr>
            </thead>
            <tbody>
              {inv.coupons.map((c) => (
                <tr key={c.id}>
                  <td className="tabular-nums">{c.couponNo}</td>
                  <td>{COUPON_TYPE[c.type]}{c.referenceCouponNo ? ` (për kuponin ${c.referenceCouponNo})` : ''}{c.env === 'test' ? ' · TEST' : ''}</td>
                  <td className="tabular-nums">{new Date(c.issuedAt).toLocaleString('sq-AL')}</td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs ${COUPON_STATUS[c.status].cls}`}>{COUPON_STATUS[c.status].label}</span>
                    {c.status !== 'sent' && c.lastError && <span className="block text-xs text-slate-500">{c.lastError}</span>}
                  </td>
                  <td className="font-mono">{c.transactionNo ?? '—'}</td>
                  <td className="text-right">
                    <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${inv.id}/coupon/${c.id}`}>Printo kuponin</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {inv.status === 'issued' && !inv.isCreditNote && (
        <div className="card space-y-3 print:hidden">
          <div className="flex flex-wrap gap-6 text-sm">
            <span>Totali: <b className="tabular-nums">{eur(inv.grossTotal)}</b></span>
            {Number(inv.credited) > 0 && <span>Kredituar: <b className="tabular-nums">− {eur(inv.credited)}</b></span>}
            <span>Paguar: <b className="tabular-nums">− {eur(inv.paid)}</b></span>
            <span className={Number(inv.balance) > 0 ? 'text-amber-700' : 'text-green-700'}>
              Mbetja: <b className="tabular-nums">{eur(inv.balance)} €</b>{Number(inv.balance) <= 0 && ' · e paguar'}
            </span>
          </div>
          {(inv.payments.length > 0 || inv.creditNotes.length > 0) && (
            <table className="table">
              <tbody>
                {inv.creditNotes.map((c) => (
                  <tr key={c.id} className={c.status === 'cancelled' ? 'text-slate-400 line-through' : ''}>
                    <td className="w-28 tabular-nums">{c.issueDate}</td>
                    <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${c.id}`}>Faturë kreditore {c.number ?? '(draft)'}</Link></td>
                    <td className="num w-32">− {eur(c.grossTotal)}</td>
                  </tr>
                ))}
                {inv.payments.map((p) => (
                  <tr key={p.id + p.amount} className={p.status === 'cancelled' ? 'text-slate-400 line-through' : ''}>
                    <td className="w-28 tabular-nums">{p.date}</td>
                    <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/payments/${p.id}`}>{isSale ? 'Arkëtim' : 'Pagesë'}{p.reference ? ` · ${p.reference}` : ''}</Link></td>
                    <td className="num w-32">− {eur(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
