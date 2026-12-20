'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { InvoiceReminders } from '@/components/invoice-reminders';
import { DocumentEmail } from '@/components/document-email';
import { Attachments } from '@/components/attachments';
import { api, eur, INVOICE_STATUS, issueInvoice, statusLabel, qty, type Invoice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const TITLE = { sales: 'Faturë', purchase: 'Faturë blerjeje' } as const;

export default function InvoicePage() {
  const { businessId, invoiceId } = useParams<{ businessId: string; invoiceId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [inv, setInv] = useState<Invoice>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelDate, setCancelDate] = useState('');

  const load = useCallback(
    () => api<Invoice>(`/businesses/${businessId}/invoices/${invoiceId}`).then(setInv, (e) => setError(e.message)),
    [businessId, invoiceId],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
      setCancelling(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!inv) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;

  const listHref = `/b/${businessId}/${inv.kind === 'sales' ? 'sales' : 'purchases'}`;
  const seller = inv.kind === 'sales' ? business : undefined;
  const st = INVOICE_STATUS[inv.status];
  const hasDiscount = inv.lines.some((l) => Number(l.discountPercent) > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={listHref}>← Lista</Link>
        <span className="flex-1" />
        {inv.status === 'draft' && can('invoices.create') && (
          <>
            <Link className="btn-secondary" href={`/b/${businessId}/invoices/${inv.id}/edit`}>Ndrysho</Link>
            <button className="btn-secondary" disabled={busy} onClick={async () => {
              if (!confirm('Ta fshij këtë draft?')) return;
              try {
                await api(`/businesses/${businessId}/invoices/${inv.id}`, { method: 'DELETE' });
                router.push(listHref);
              } catch (err) {
                setError((err as Error).message);
              }
            }}>Fshi draftin</button>
          </>
        )}
        {inv.status === 'draft' && can('invoices.issue') && (
          <button className="btn" disabled={busy} onClick={() => act(() => issueInvoice(businessId, inv.id))}>
            {inv.kind === 'sales' ? 'Lësho faturën' : 'Regjistro faturën'}
          </button>
        )}
        {inv.status === 'issued' && can('invoices.issue') && inv.payments.length === 0 && !inv.opening && !inv.creditNotes.some((n) => n.status === 'issued') && (
          <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>Anulo faturën</button>
        )}
        {inv.status === 'issued' && !inv.opening && can('invoices.issue') && Number(inv.creditedTotal) < Number(inv.total) && (
          <Link className="btn-secondary" href={`/b/${businessId}/credit-notes/new?invoice=${inv.id}`}>
            {inv.kind === 'sales' ? 'Kthim / notë krediti' : 'Notë krediti nga furnitori'}
          </Link>
        )}
        {inv.kind === 'purchase' && inv.status === 'issued' && can('invoices.issue') && !inv.opening && (
          <Link className="btn-secondary" href={`/b/${businessId}/imports?invoice=${inv.id}`}>Shto deklaratën doganore</Link>
        )}
        <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}
      {!!inv.stockShortages?.length && (
        <aside className="rounded-md border border-amber-400 p-3 text-sm print:hidden">
          <strong>Mungesë stoku në momentin e lëshimit</strong>
          <ul>{inv.stockShortages.map((s, i) => <li key={i}>{s.name} · {qty(s.missing)}</li>)}</ul>
          <p>Këto sasi dhe kostot e tyre nuk janë zbritur nga magazina. Kontrollo regjistrimet e inventarit.</p>
        </aside>
      )}

      {cancelling && (
        <div className="card flex flex-wrap items-end gap-3 border-amber-300 bg-amber-50 print:hidden">
          <p className="w-full text-sm text-amber-900">
            Anulimi bën regjistrim storno në librin kryesor. Fatura mbetet në arkiv dhe numri i saj nuk ripërdoret.
            Nëse periudha e faturës është mbyllur, zgjidh një datë në periudhë të hapur.
          </p>
          <div className="w-44">
            <label className="label" htmlFor="cdate">Data e anulimit</label>
            <input id="cdate" className="input" type="date" min={inv.issueDate} value={cancelDate} onChange={(e) => setCancelDate(e.target.value)} />
          </div>
          <button className="btn bg-red-700 hover:bg-red-800" disabled={busy}
            onClick={() => act(() => api(`/businesses/${businessId}/invoices/${inv.id}/cancel`, { method: 'POST', json: cancelDate ? { date: cancelDate } : {} }))}>
            Konfirmo anulimin
          </button>
        </div>
      )}

      <article className="card space-y-8 print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap justify-between gap-6">
          <div>
            <h1 className="text-2xl font-semibold">
              {TITLE[inv.kind]} {inv.number ? `nr. ${inv.number}` : '(draft)'}
            </h1>
            <span className={`mt-2 inline-block rounded px-2 py-0.5 text-xs ${st.cls} ${inv.status === 'issued' ? 'print:hidden' : ''}`}>{statusLabel(inv.kind, inv.status)}</span>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Data</dt><dd className="tabular-nums">{inv.issueDate}</dd>
            {inv.dueDate && (<><dt className="text-slate-500">Afati i pagesës</dt><dd className="tabular-nums">{inv.dueDate}</dd></>)}
          </dl>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <Party title={inv.kind === 'sales' ? 'Shitësi' : 'Blerësi'} p={business ? {
            name: business.name, nui: business.nui, vatNumber: business.vatNumber, address: business.address,
            city: business.municipality, fiscalNumber: business.fiscalNumber,
          } : undefined} />
          <Party title={inv.kind === 'sales' ? 'Blerësi' : 'Furnitori'} p={inv.partner} />
        </section>

        {inv.opening ? (
          <section className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
            <p>
              Faturë e papaguar nga para fillimit në Kontabilist, e hyrë me{' '}
              <Link className="text-blue-700 hover:underline print:no-underline" href={`/b/${businessId}/opening`}>gjendjen fillestare</Link>.
              Rreshtat dhe TVSH janë në programin e vjetër; këtu mbahet vetëm shuma e papaguar.
            </p>
            <p className="mt-2 text-base font-semibold">Shuma e papaguar në fillim: <span className="tabular-nums">{eur(inv.total)} €</span></p>
          </section>
        ) : (
          <>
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
              <th className="w-28 num">Totali</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l) => (
              <tr key={l.id}>
                <td className="tabular-nums text-slate-500">{l.lineNo}</td>
                <td>
                  {l.description}
                  {!seller && <div className="text-xs text-slate-500 print:hidden">{l.accountCode} · {l.accountName}{l.projectCode && <> · Projekti <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/projects/${l.projectId}`}>{l.projectCode}</Link></>}</div>}
                </td>
                <td className="num">{qty(l.quantity)} {l.unit}</td>
                <td className="num">{eur(l.unitPrice)}</td>
                {hasDiscount && <td className="num">{Number(l.discountPercent) ? qty(l.discountPercent, 2) : ''}</td>}
                <td className="num">{l.vatExempt ? <span title="I liruar nga TVSH">Liruar</span> : `${qty(l.vatRate, 2)}%`}{l.vatDeductible === false && Number(l.vat) !== 0 && <span className="ml-1 block text-xs text-amber-700" title="TVSH e kësaj blerjeje nuk zbritet: është në kosto">pa zbritje</span>}</td>
                <td className="num">{eur(l.net)}</td>
                <td className="num">{eur(l.total)}</td>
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
              {inv.vatBreakdown.map((v) => (
                <tr key={v.rate}><td className="pr-6">{v.rate}%</td><td className="num pr-6">{eur(v.net)}</td><td className="num">{eur(v.vat)}</td></tr>
              ))}
            </tbody>
          </table>
          <dl className="grid min-w-64 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-slate-500">Neto</dt><dd className="num">{eur(inv.subtotal)}</dd>
            <dt className="text-slate-500">TVSH</dt><dd className="num">{eur(inv.vatTotal)}</dd>
            <dt className="border-t border-slate-300 pt-1 text-base font-semibold">Për pagesë (€)</dt>
            <dd className="num border-t border-slate-300 pt-1 text-base font-semibold">{eur(inv.total)}</dd>
            {Number(inv.whtAmount) > 0 && (
              <>
                <dt className="text-slate-500">Tatimi i mbajtur në burim {Number(inv.whtRate)}%</dt><dd className="num">−{eur(inv.whtAmount)}</dd>
                <dt className="font-semibold">Për furnitorin (€)</dt><dd className="num font-semibold">{eur((Number(inv.total) - Number(inv.whtAmount)).toFixed(2))}</dd>
              </>
            )}
          </dl>
        </section>
          </>
        )}

        {inv.status === 'issued' && (
          <section className="rounded-md border border-slate-200 p-3 text-sm print:hidden">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <span className="font-medium">Pagesat</span>
              <span>Paguar: <span className="tabular-nums">{eur(inv.paid)} €</span></span>
              <span className={Number(inv.remaining) > 0 ? 'text-amber-800' : 'text-green-700'}>
                {Number(inv.remaining) > 0 ? <>Mbetet: <span className="tabular-nums">{eur(inv.remaining)} €</span></> : '✓ E paguar plotësisht'}
              </span>
              {Number(inv.remaining) > 0 && (
                <span className="ml-auto flex gap-4">
                  {can('cash.manage') && (
                    <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/cash?invoice=${inv.id}`}>
                      {inv.kind === 'sales' ? 'Arkëto me arkë' : 'Paguaj me arkë'} →
                    </Link>
                  )}
                  {can('bank.manage') && <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/bank`}>Përputh pagesën te Banka →</Link>}
                </span>
              )}
            </div>
            {inv.payments.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-slate-600">
                {inv.payments.map((p) => (
                  <li key={p.id} className="tabular-nums">
                    {p.date} ·{' '}
                    {p.withholding
                      ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/withholding?year=${p.date.slice(0, 4)}&month=${Number(p.date.slice(5, 7))}`}>tatim i mbajtur në burim (i paguhet ATK-së)</Link>
                      : p.cashDocumentId
                      ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/cash/${p.cashDocumentId}`}>me arkë · {p.cashNumber}</Link>
                      : p.creditNoteId
                        ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/credit-notes/${p.creditNoteId}`}>me notë krediti · {p.creditNoteNumber}</Link>
                        : 'me bankë'}
                    {' '}· {eur(p.amount)} €
                    {p.farmerTax != null && <Link className="underline" href={`/b/${businessId}/withholding?year=${p.date.slice(0, 4)}&month=${Number(p.date.slice(5, 7))}`}> + {eur(p.farmerTax)} € tatim në burim (3%)</Link>}
                  </li>
                ))}
              </ul>
            )}
            {inv.payments.some((p) => !p.withholding) && can('invoices.issue') && (
              <p className="mt-2 text-xs text-slate-500">
                Fatura me pagesa nuk anulohet. Për ta anuluar, hiq më parë pagesën (përputhjen te Banka ose mandatin te Arka).
                {inv.kind === 'sales' ? ' Për kthim malli ose zbritje pas lëshimit, lësho notë krediti.' : ' Për kthim malli te furnitori ose zbritje, regjistro notën e tij të kreditit.'}
              </p>
            )}
          </section>
        )}

        {inv.creditNotes.length > 0 && (
          <section className="rounded-md border border-orange-200 bg-orange-50/50 p-3 text-sm print:hidden">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <span className="font-medium">Kthimet dhe notat e kreditit</span>
              <span>Kredituar: <span className="tabular-nums">{eur(inv.creditedTotal)} €</span></span>
            </div>
            <ul className="mt-2 space-y-0.5 text-slate-700">
              {inv.creditNotes.map((n) => (
                <li key={n.id} className={`tabular-nums ${n.status === 'cancelled' ? 'text-slate-400 line-through' : ''}`}>
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/credit-notes/${n.id}`}>{n.number}</Link>
                  {' '}· {n.issueDate} · {n.returnGoods ? 'kthim malli' : 'zbritje'} · {n.reason} · <span className="font-medium">−{eur(n.total)} €</span>
                  {Number(n.refund) > 0 && n.status === 'issued' && (
                    <span className="text-amber-800"> ({inv.kind === 'sales' ? 'për t’i kthyer klientit' : 'furnitori na kthen'} {eur(n.refund)} €)</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {inv.status !== 'draft' && inv.kind === 'sales' && (
          <DocumentEmail base={`/businesses/${businessId}/invoices/${inv.id}`} partnerEmail={inv.partner.email ?? null} canSend={inv.status === 'issued' && can('invoices.issue')} xml={inv.status === 'issued'} />
        )}

        {inv.status === 'issued' && inv.kind === 'sales' && (
          <InvoiceReminders businessId={businessId} invoiceId={inv.id} partnerEmail={inv.partner.email ?? null}
            canSend={can('invoices.issue')} open={Number(inv.remaining) > 0} />
        )}

        {inv.notes && <p className="whitespace-pre-line text-sm text-slate-600">{inv.notes}</p>}

        <div className="print:hidden">
          <Attachments compact businessId={businessId} entity="invoice" entityId={inv.id}
            title={inv.kind === 'purchase' ? 'Fatura e skanuar dhe dokumentet' : 'Dokumentet e bashkëngjitura'} />
        </div>

        {inv.journalEntryId && (
          <p className="text-xs text-slate-500 print:hidden">
            Regjistrimi kontabël: <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>shih te regjistrimet</Link>
            {inv.cancelledAt && <> · anuluar më {inv.cancelledAt.slice(0, 10)} me storno</>}
          </p>
        )}
      </article>
    </div>
  );
}

function Party({ title, p }: {
  title: string;
  p?: { name: string; nui?: string | null; vatNumber?: string | null; fiscalNumber?: string | null; address?: string | null; city?: string | null; email?: string | null; phone?: string | null };
}) {
  return (
    <div className="text-sm">
      <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{title}</h2>
      {p && (
        <>
          <p className="font-semibold">{p.name}</p>
          {(p.address || p.city) && <p>{[p.address, p.city].filter(Boolean).join(', ')}</p>}
          {p.nui && <p>NUI: {p.nui}</p>}
          {p.fiscalNumber && <p>Nr. fiskal: {p.fiscalNumber}</p>}
          {p.vatNumber && <p>Nr. TVSH: {p.vatNumber}</p>}
          {p.email && <p>{p.email}</p>}
          {p.phone && <p>{p.phone}</p>}
        </>
      )}
    </div>
  );
}
