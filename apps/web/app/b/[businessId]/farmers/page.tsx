'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useBusiness } from '@/components/business-context';
import { PartnerForm } from '@/components/partner-form';
import { api, eur, INVOICE_STATUS, type Partner, type Invoice, type InvoiceSummary } from '@/lib/api';
import { farmerPayment } from '@/lib/farmer-payment';

export default function FarmersPage() {
  const { businessId } = useParams<{ businessId: string }>();
  return <Register key={businessId} businessId={businessId} />;
}

function Register({ businessId }: { businessId: string }) {
  const business = useBusiness();
  const permissions = business?.access?.permissions ?? [];
  const root = '/b/' + businessId;
  const endpoint = '/businesses/' + businessId;
  const [partners, setPartners] = useState<Partner[]>();
  const [rows, setRows] = useState<InvoiceSummary[]>([]);
  const [selected, select] = useState('');
  const [editing, edit] = useState<Partner | 'new'>();
  const [error, setError] = useState('');
  const [month, setMonth] = useState('');
  const [opened, open] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    Promise.all([
      api<Partner[]>(endpoint + '/partners?role=supplier', options),
      api<InvoiceSummary[]>(endpoint + '/invoices?kind=purchase', options),
    ]).then(([p, i]) => {
      if (!controller.signal.aborted) { setPartners(p); setRows(i); }
    }, e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [endpoint]);
  const farmers = (partners ?? []).filter(p => p.farmerType);
  const farmer = farmers.find(p => p.id === selected);
  const ids = new Set(farmers.map(p => p.id));
  const purchases = rows.filter(i => (selected ? i.partnerId === selected : ids.has(i.partnerId)) && i.issueDate.startsWith(month));
  const issued = purchases.filter(i => i.status === 'issued');
  const total = issued.reduce((sum, i) => sum + Math.round(Number(i.total) * 100), 0);
  const outstanding = issued.reduce((sum, i) => sum + Math.round(Number(i.total) * 100) - Math.round(Number(i.paid) * 100), 0);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Blerjet nga fermerët</h1>
      {partners && permissions.includes('partners.manage') && <button className="btn" onClick={() => edit('new')}>+ Fermer i ri</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!partners && !error && <p>Duke ngarkuar…</p>}
    {editing && <div className="card">
      <PartnerForm key={editing === 'new' ? 'new' : editing.id} farmer businessId={businessId}
        partner={editing === 'new' ? undefined : editing} defaults={{ isSupplier: true, isCustomer: false }}
        onCancel={() => edit(undefined)} onSaved={p => {
          setPartners(old => [...(old ?? []).filter(x => x.id !== p.id), p].sort((a,b) => a.name.localeCompare(b.name)));
          select(p.id); edit(undefined); open('');
        }} />
    </div>}
    {partners && <div className="card space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1">Fermeri
          <select className="input" value={selected} onChange={e => { select(e.target.value); open(''); }}>
            <option value="">Të gjithë ({farmers.length})</option>
            {farmers.map(p => <option key={p.id} value={p.id}>{p.name} · {p.farmerNumber || p.city || p.nui || '—'}</option>)}
          </select>
        </label>
        <label>Muaji i faturës<input className="input" type="month" value={month} onChange={e => setMonth(e.target.value)} /></label>
        {month && <button className="btn-secondary" onClick={() => setMonth('')}>Të gjithë muajt</button>}
      </div>
      {farmer ? <>
        <p>{farmer.farmerType === 'individual' ? 'Pa biznes të regjistruar' : 'Biznes i regjistruar'} · NIF {farmer.farmerNumber || '—'} · Nr. fiskal {farmer.farmerTaxId || '—'}</p>
        <div className="flex flex-wrap gap-2">
          {permissions.includes('partners.manage') && <button className="btn-secondary" onClick={() => edit(farmer)}>Ndrysho profilin</button>}
          {permissions.includes('invoices.create') && <Link className="btn" href={root + '/invoices/new?kind=purchase&supplier=' + farmer.id}>+ Blerje e re</Link>}
        </div>
      </> : <p className="text-sm">Për furnitorët ekzistues cakto profilin e fermerit te <Link className="underline" href={root + '/partners'}>Partnerët</Link>. Këtu shfaqen të gjitha blerjet e tyre sipas profilit aktual.</p>}
    </div>}
    {partners && <section className="card space-y-3">
      <h2 className="font-semibold">{issued.length} fatura të lëshuara · {eur(total / 100)} € · Mbeten {eur(outstanding / 100)} €</h2>
      <p className="text-sm">Totali para kthimeve. Mbetja përfshin shlyerjet e regjistruara deri tani.</p>
      {!purchases.length && <p>Nuk ka blerje për këtë përzgjedhje.</p>}
      {purchases.map(i => <article className="border-t border-slate-200 py-3" key={i.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><Link className="font-medium underline" href={root + '/invoices/' + i.id}>{i.partnerName} · {i.number || 'Pa numër'}</Link>
            <p className="text-sm">{i.issueDate} · {INVOICE_STATUS[i.status].label} · {eur(i.total)} €</p>
          </div>
          <button className="btn-secondary" aria-expanded={opened === i.id} onClick={() => open(opened === i.id ? '' : i.id)}>
            {opened === i.id ? 'Mbyll' : 'Artikujt dhe pagesat'}
          </button>
        </div>
        {opened === i.id && <Details url={endpoint + '/invoices/' + i.id} bi={business?.legalForm === 'bi'} />}
      </article>)}
    </section>}
  </div>;
}

function Details({ url, bi }: { url: string; bi: boolean }) {
  const [invoice, set] = useState<Invoice>();
  const [error, fail] = useState('');
  useEffect(() => {
    const c = new AbortController();
    api<Invoice>(url, { signal: c.signal, cache: 'no-store' }).then(set, e => { if (!c.signal.aborted) fail(e.message); });
    return () => c.abort();
  }, [url]);
  if (!invoice) return <p>{error || 'Duke ngarkuar…'}</p>;
  const p = invoice.partner;
  const eligible = bi && p.country === 'XK' && p.farmerType === 'individual' && !p.nui && !p.vatNumber
    && !invoice.whtCategory && !invoice.opening && invoice.status === 'issued' && Number(invoice.vatTotal) === 0;
  return <div className="mt-3 space-y-2 text-sm">
    {invoice.lines.map(l => <p key={l.id}>{l.description} · {l.quantity} {l.unit} × {l.unitPrice} € · {eur(l.total)} € {l.itemCode && '· Stok ' + l.itemCode}</p>)}
    {invoice.whtCategory && <p>Tatim i regjistruar në faturë {eur(invoice.whtAmount)} €. Mos e regjistro përsëri.</p>}
    {!invoice.payments.length && <p>Nuk ka pagesa të regjistruara.</p>}
    {eligible && Number(invoice.remaining) > 0 && <>
      <p>Për regjistrim zgjidh faturën te Banka ose Arka, shëno këstin bruto dhe konfirmo tatimin 3% kur zbatohet.</p>
      <Worksheet />
    </>}
    {invoice.payments.map(payment => <div key={payment.id} className="rounded border border-slate-200 p-3">
      <p>{payment.date} · {payment.withholding ? 'Tatim në burim' : payment.creditNoteId ? 'Notë krediti' : payment.cashDocumentId ? 'Arkë ' + payment.cashNumber : 'Bankë'} · {eur(payment.amount)} €</p>
      {payment.farmerTax != null ? <p>Mbajtur në burim 3% · {eur(payment.farmerTax)} € · Bruto {eur(Number(payment.amount) + Number(payment.farmerTax))} €</p>
        : eligible && (payment.cashDocumentId || payment.bankTransactionId) && <Worksheet amount={payment.amount} />}
    </div>)}
    {invoice.status === 'issued' && <p className="font-medium">Mbeten {eur(invoice.remaining)} €</p>}
  </div>;
}

function Worksheet({ amount }: { amount?: string }) {
  const [gross, setGross] = useState('');
  const [confirmed, confirm] = useState(false);
  const result = confirmed && farmerPayment(gross);
  return <details className="mt-2">
    <summary className="cursor-pointer underline">{amount ? 'Kontrollo tatimin e kësaj pagese për B.I.' : 'Llogarit këstin e ardhshëm për B.I.'}</summary>
    <p className="my-2">Vetëm për kontroll. Nuk ruhet, nuk ndryshon saldon dhe nuk kalon në deklaratë.</p>
    <label><input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} /> Kam verifikuar që kjo pagesë është për produkte bujqësore të papërpunuara nga fermer pa biznes dhe i nënshtrohet normës 3%.</label>
    {confirmed && <label className="mt-2 block">Shuma bruto e këtij kësti (€)
      <input className="input" inputMode="decimal" value={gross} onChange={e => setGross(e.target.value)} />
    </label>}
    {result ? <div aria-live="polite">
      <p>Tatimi 3% · {eur(result.tax / 100)} € · Neto për fermerin {eur(result.net / 100)} €</p>
      {amount && <p>{result.net === Math.round(Number(amount) * 100) ? 'Neto përputhet me pagesën.' : 'Neto ndryshon nga pagesa e regjistruar. Kontrollo dokumentin.'}</p>}
    </div> : confirmed && gross && <p>Shëno një shumë pozitive me deri në dy shifra dhjetore.</p>}
  </details>;
}
