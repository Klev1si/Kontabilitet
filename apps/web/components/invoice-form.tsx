'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, eur, PAYMENT_METHOD, type Account, type Invoice, type InvoiceKind, type Item, type Partner, type PaymentMethod, type Warehouse } from '@/lib/api';
import { lineAmounts } from '@/lib/invoice-math';
import { useBusiness } from '@/components/business-context';

type Line = {
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  vatRate: string;
  vatExemptionReason: string;
  ediZeroCode: string;
  accountId: string;
  /** Artikulli nga katalogu (bosh = rresht i lirë) */
  itemId: string;
  warehouseId: string;
};

const today = () => new Date().toISOString().slice(0, 10);
/** UA 01/2026 neni 45: 48 orë për rikthimin e pajisjes + 5 ditë për regjistrimin e kuponëve letër. */
const PAPER_DEADLINE_DAYS = 7;
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Kolona e librit të shitjeve në EDI për rreshtat me 0%. */
const EDI_ZERO_OPTIONS: [string, string][] = [
  ['9', 'E liruar pa të drejtë kreditimi'],
  ['11', 'Eksport'],
  ['10a', 'Shërbim jashtë Kosovës'],
  ['10b', 'Ngarkesë e kundërt vendore'],
  ['10c', 'E liruar me të drejtë kreditimi'],
];

export function InvoiceForm({
  businessId, kind, invoice, creditFor, onSaved,
}: {
  businessId: string;
  kind: InvoiceKind;
  invoice?: Invoice;
  /** Faturë kreditore e re për këtë faturë: partneri fiksohet dhe rreshtat kopjohen */
  creditFor?: Invoice;
  onSaved: (inv: Invoice) => void;
}) {
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const isSale = kind === 'sale';
  const vatRegistered = business?.vatRegistered ?? false;

  const [partners, setPartners] = useState<Partner[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const isCredit = !!creditFor || !!invoice?.isCreditNote;
  const source = invoice ?? creditFor;
  const [partnerId, setPartnerId] = useState(invoice?.partnerId ?? creditFor?.partnerId ?? '');
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? today());
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? '');
  const [number, setNumber] = useState(invoice?.kind === 'purchase' ? (invoice.number ?? '') : '');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(invoice?.paymentMethod ?? 'other');
  // Kuponi nga blloku letër (UA 01/2026 neni 45): numri serik dhe koha e shitjes, në orën lokale.
  const [paper, setPaper] = useState(!!invoice?.paperCouponNo);
  const [paperNo, setPaperNo] = useState(invoice?.paperCouponNo ?? '');
  const [paperAt, setPaperAt] = useState(invoice?.paperSoldAt ? toLocalInput(invoice.paperSoldAt) : '');
  const [lines, setLines] = useState<Line[]>(
    source?.lines.map((l) => ({
      description: l.description, unit: l.unit, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)),
      discountPct: Number(l.discountPct) ? String(Number(l.discountPct)) : '', vatRate: String(Number(l.vatRate)),
      vatExemptionReason: l.vatExemptionReason ?? '', ediZeroCode: l.ediZeroCode ?? '9', accountId: l.accountId,
      itemId: l.itemId ?? '', warehouseId: l.warehouseId ?? '',
    })) ?? [],
  );
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const lineAccounts = useMemo(
    () => accounts.filter((a) => a.isPostable && a.isActive && (isSale ? a.type === 'revenue' : a.type === 'expense' || a.type === 'asset')),
    [accounts, isSale],
  );
  const defaultAccount = useMemo(() => {
    const pref = isSale ? '4100' : '1300';
    return (lineAccounts.find((a) => a.code === pref) ?? lineAccounts[0])?.id ?? '';
  }, [lineAccounts, isSale]);
  const defaultRate = isSale && !vatRegistered ? '0' : '18';
  const emptyLine = (): Line => ({
    description: '', unit: 'copë', quantity: '1', unitPrice: '', discountPct: '', vatRate: defaultRate, vatExemptionReason: '', ediZeroCode: '9', accountId: defaultAccount,
    itemId: '', warehouseId: '',
  });
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const activeWarehouses = warehouses.filter((w) => w.isActive);
  const canStock = business?.access?.permissions.includes('inventory.read') ?? false;

  useEffect(() => {
    if (!canStock) return;
    Promise.all([
      api<Item[]>(`/businesses/${businessId}/items`),
      api<Warehouse[]>(`/businesses/${businessId}/warehouses`),
    ]).then(([i, w]) => { setItems(i); setWarehouses(w); }, (e) => setError(e.message));
  }, [businessId, canStock]);

  /** Zgjedhja e artikullit plotëson përshkrimin, njësinë, çmimin, TVSH-në, llogarinë dhe magazinën. */
  function pickItem(i: number, itemId: string) {
    const it = itemById.get(itemId);
    if (!it) return setLine(i, { itemId: '', warehouseId: '' });
    const goods = it.kind === 'goods';
    const accountId = isSale ? it.revenueAccountId : goods ? it.inventoryAccountId : it.expenseAccountId;
    setLine(i, {
      itemId, description: it.name, unit: it.unit,
      ...(isSale && it.salePrice ? { unitPrice: String(Number(it.salePrice)) } : {}),
      vatRate: isSale && !vatRegistered ? '0' : String(Number(it.vatRate)),
      ...(accountId ? { accountId } : {}),
      warehouseId: goods ? (lines[i].warehouseId || activeWarehouses[0]?.id || '') : '',
    });
  }

  useEffect(() => {
    Promise.all([
      api<Partner[]>(`/businesses/${businessId}/partners?kind=${isSale ? 'customer' : 'supplier'}`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
    ]).then(([p, a]) => {
      setPartners(p.filter((x) => x.isActive || x.id === invoice?.partnerId || x.id === creditFor?.partnerId));
      setAccounts(a);
    }, (e) => setError(e.message));
  }, [businessId, isSale, invoice?.partnerId, creditFor?.partnerId]);

  // Rreshti i parë shtohet kur dihen llogaritë dhe statusi i TVSH-së.
  useEffect(() => {
    if (!source && lines.length === 0 && defaultAccount && business) setLines([emptyLine()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultAccount, business]);

  const computed = lines.map((l) => lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.vatRate));
  const totals = useMemo(() => {
    const byRate = new Map<string, { net: number; vat: number }>();
    let net = 0;
    let vat = 0;
    computed.forEach((c, i) => {
      net += c.net;
      vat += c.vat;
      const r = lines[i].vatRate;
      const cur = byRate.get(r) ?? { net: 0, vat: 0 };
      byRate.set(r, { net: cur.net + c.net, vat: cur.vat + c.vat });
    });
    return { net, vat, gross: net + vat, byRate: [...byRate.entries()].sort((a, b) => Number(b[0]) - Number(a[0])) };
  }, [computed, lines]);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const paperDeadline = paper && paperAt ? new Date(new Date(paperAt).getTime() + PAPER_DEADLINE_DAYS * 86400_000) : null;
  const ready = (!paper || (paperNo.trim() && paperAt)) && partnerId && lines.length > 0 && computed.every((c) => c.valid) && lines.every((l) => l.description && l.accountId && l.unitPrice) && totals.gross > 0;

  async function save(issue: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const body = {
        partnerId, issueDate, dueDate: dueDate || undefined, notes: notes || undefined, paymentMethod, issue,
        paperCoupon: isSale && !isCredit && paper ? { number: paperNo, soldAt: new Date(paperAt).toISOString() } : undefined,
        number: !isSale && number ? number : undefined,
        lines: lines.map((l) => ({
          description: l.description, unit: l.unit || 'copë', quantity: l.quantity, unitPrice: l.unitPrice,
          discountPct: l.discountPct || '0', vatRate: l.vatRate, accountId: l.accountId,
          itemId: l.itemId || undefined, warehouseId: l.itemId && l.warehouseId ? l.warehouseId : undefined,
          vatExemptionReason: l.vatRate === '0' && l.vatExemptionReason ? l.vatExemptionReason : undefined,
          ediZeroCode: isSale && l.vatRate === '0' ? l.ediZeroCode : undefined,
        })),
      };
      const saved = invoice
        ? await api<Invoice>(`/businesses/${businessId}/invoices/${invoice.id}`, { method: 'PUT', json: body })
        : await api<Invoice>(`/businesses/${businessId}/invoices`, { method: 'POST', json: { kind, creditNoteOf: creditFor?.id, ...body } });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {creditFor && (
        <p className="rounded-md bg-blue-50 p-3 text-sm text-blue-800">
          Faturë kreditore për faturën nr. {creditFor.number}. Rreshtat u kopjuan nga origjinalja: ul sasitë ose çmimet sa duhet të korrigjohet
          (mbetet për t’u kredituar: {eur(Number(creditFor.grossTotal) - Number(creditFor.credited))} €).
        </p>
      )}
      {isSale && !vatRegistered && business && (
        <p className="rounded-md bg-blue-50 p-3 text-sm text-blue-800">Biznesi nuk është i regjistruar për TVSH, prandaj faturat e shitjes lëshohen me TVSH 0%.</p>
      )}
      <div className="card grid gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="partner">{isSale ? 'Klienti' : 'Furnitori'}</label>
          <select className="input" id="partner" value={partnerId} disabled={isCredit} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">Zgjidh…</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}{p.nui ? ` · ${p.nui}` : ''}</option>)}
          </select>
          {can('partners.manage') && !isCredit && (
            <Link href={`/b/${businessId}/partners`} className="mt-1 inline-block text-xs text-blue-700 hover:underline">+ Shto partner të ri</Link>
          )}
        </div>
        <div>
          <label className="label" htmlFor="issueDate">Data e faturës</label>
          <input className="input" id="issueDate" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="dueDate">Afati i pagesës</label>
          <input className="input" id="dueDate" type="date" value={dueDate} min={issueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        {!isSale && (
          <div className="sm:col-span-2">
            <label className="label" htmlFor="number">{isCredit ? 'Numri i faturës kreditore të furnitorit' : 'Numri i faturës së furnitorit'}</label>
            <input className="input" id="number" value={number} onChange={(e) => setNumber(e.target.value)} />
          </div>
        )}
        {isSale && (
          <div className="sm:col-span-2">
            <label className="label" htmlFor="paymentMethod">Mënyra e pagesës (për kuponin fiskal)</label>
            <select className="input" id="paymentMethod" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
              {Object.entries(PAYMENT_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        )}
        {isSale && !isCredit && (
          <div className="sm:col-span-4 rounded-md border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={paper} onChange={(e) => setPaper(e.target.checked)} />
              Kupon nga blloku letër (kur SEF-i nuk punonte)
            </label>
            {paper && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="label" htmlFor="paperNo">Numri serik i kuponit letër</label>
                  <input className="input" id="paperNo" value={paperNo} onChange={(e) => setPaperNo(e.target.value)} />
                </div>
                <div>
                  <label className="label" htmlFor="paperAt">Data dhe ora e shitjes</label>
                  <input className="input" id="paperAt" type="datetime-local" value={paperAt} onChange={(e) => { setPaperAt(e.target.value); if (e.target.value) setIssueDate(e.target.value.slice(0, 10)); }} />
                </div>
                <p className={`self-end text-xs ${paperDeadline && paperDeadline < new Date() ? 'text-red-700' : 'text-slate-500'}`}>
                  {paperDeadline
                    ? `Afati për regjistrim (48 orë + 5 ditë): ${paperDeadline.toLocaleString('sq-AL')}${paperDeadline < new Date() ? ' (ka kaluar; regjistroje gjithsesi dhe njofto ATK-në)' : ''}`
                    : 'Kuponi fiskal merr kohën e shitjes së shënuar në kuponin letër.'}
                </p>
              </div>
            )}
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="label" htmlFor="notes">Shënime</label>
          <input className="input" id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[1200px]">
          <thead>
            <tr>
              {items.length > 0 && <th className="w-48">Artikulli</th>}
              <th className="min-w-48">Përshkrimi</th><th className="w-20">Njësia</th><th className="num w-20">Sasia</th><th className="num w-24">Çmimi pa TVSH</th>
              <th className="num w-20">Zbritja %</th><th className="w-28">TVSH</th><th className="w-48">Llogaria</th>
              <th className="num w-24">Neto</th><th className="num w-24">Me TVSH</th><th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                {items.length > 0 && (
                  <td>
                    <select className="input" value={l.itemId} aria-label={`Artikulli rreshti ${i + 1}`} onChange={(e) => pickItem(i, e.target.value)}>
                      <option value="">— pa artikull —</option>
                      {items.filter((it) => it.isActive || it.id === l.itemId).map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.code} · {it.name}{it.kind === 'goods' && it.quantity != null ? ` (${Number(it.quantity)} ${it.unit})` : ''}
                        </option>
                      ))}
                    </select>
                    {itemById.get(l.itemId)?.kind === 'goods' && activeWarehouses.length > 1 && (
                      <select className="input mt-1 text-xs" value={l.warehouseId} aria-label={`Magazina rreshti ${i + 1}`} onChange={(e) => setLine(i, { warehouseId: e.target.value })}>
                        {activeWarehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    )}
                  </td>
                )}
                <td>
                  <input className="input" value={l.description} aria-label={`Përshkrimi i rreshtit ${i + 1}`} onChange={(e) => setLine(i, { description: e.target.value })} />
                  {l.vatRate === '0' && isSale && vatRegistered && (
                    <input className="input mt-1 text-xs" placeholder="Arsyeja për TVSH 0% (p.sh. eksport)" value={l.vatExemptionReason}
                      aria-label={`Arsyeja e TVSH 0% rreshti ${i + 1}`} onChange={(e) => setLine(i, { vatExemptionReason: e.target.value })} />
                  )}
                  {l.vatRate === '0' && isSale && vatRegistered && (
                    <select className="input mt-1 text-xs" value={l.ediZeroCode} aria-label={`Kolona në EDI për rreshtin ${i + 1}`}
                      onChange={(e) => setLine(i, { ediZeroCode: e.target.value })}>
                      {EDI_ZERO_OPTIONS.map(([v, t]) => <option key={v} value={v}>Libri i shitjes: [{v}] {t}</option>)}
                    </select>
                  )}
                </td>
                <td><input className="input" value={l.unit} aria-label={`Njësia rreshti ${i + 1}`} onChange={(e) => setLine(i, { unit: e.target.value })} /></td>
                <td><input className="input num" inputMode="decimal" value={l.quantity} aria-label={`Sasia rreshti ${i + 1}`} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                <td><input className="input num" inputMode="decimal" value={l.unitPrice} aria-label={`Çmimi rreshti ${i + 1}`} onChange={(e) => setLine(i, { unitPrice: e.target.value })} /></td>
                <td><input className="input num" inputMode="decimal" value={l.discountPct} aria-label={`Zbritja rreshti ${i + 1}`} onChange={(e) => setLine(i, { discountPct: e.target.value })} /></td>
                <td>
                  <select className="input" value={l.vatRate} aria-label={`TVSH rreshti ${i + 1}`} disabled={isSale && !vatRegistered} onChange={(e) => setLine(i, { vatRate: e.target.value })}>
                    <option value="18">18%</option><option value="8">8%</option><option value="0">0%</option>
                  </select>
                </td>
                <td>
                  <select className="input" value={l.accountId} aria-label={`Llogaria rreshti ${i + 1}`}
                    disabled={!isSale && itemById.get(l.itemId)?.kind === 'goods'}
                    title={!isSale && itemById.get(l.itemId)?.kind === 'goods' ? 'Malli i blerë shkon te llogaria e stokut të artikullit' : undefined}
                    onChange={(e) => setLine(i, { accountId: e.target.value })}>
                    {lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                  </select>
                </td>
                <td className="num pt-4">{eur(computed[i].net / 100)}</td>
                <td className="num pt-4">{eur(computed[i].gross / 100)}</td>
                <td className="pt-4">
                  {lines.length > 1 && (
                    <button className="text-slate-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Hiq rreshtin">✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-start justify-between gap-6 p-4">
          <button className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Rresht</button>
          <dl className="grid min-w-72 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            {totals.byRate.map(([rate, v]) => (
              <div key={rate} className="contents text-slate-600">
                <dt>Baza {rate}% / TVSH</dt>
                <dd className="num">{eur(v.net / 100)} / {eur(v.vat / 100)}</dd>
              </div>
            ))}
            <dt className="border-t border-slate-200 pt-1">Neto</dt><dd className="num border-t border-slate-200 pt-1">{eur(totals.net / 100)}</dd>
            <dt>TVSH</dt><dd className="num">{eur(totals.vat / 100)}</dd>
            <dt className="text-base font-semibold">Totali</dt><dd className="num text-base font-semibold">{eur(totals.gross / 100)} €</dd>
          </dl>
        </div>
      </div>

      <div className="flex gap-3">
        {can('invoices.issue') && (
          <button className="btn" disabled={busy || !ready || (!isSale && !number)} onClick={() => save(true)}>
            {isCredit ? (isSale ? 'Lësho faturën kreditore' : 'Regjistro faturën kreditore') : isSale ? 'Lësho faturën' : 'Regjistro faturën'}
          </button>
        )}
        <button className="btn-secondary" disabled={busy || !ready} onClick={() => save(false)}>Ruaj si draft</button>
      </div>
      {can('invoices.issue') && (
        <p className="text-xs text-slate-500">
          {isCredit
            ? 'Fatura kreditore postohet në drejtim të kundërt me faturën origjinale dhe ul mbetjen e saj dhe TVSH-në e periudhës.'
            : isSale
              ? 'Kur lëshohet, fatura merr numrin rendor dhe postohet në libër: Db 1200 Klientët, Kr të hyrat dhe Kr 2200 TVSH e pagueshme.'
              : 'Kur regjistrohet, fatura postohet në libër: Db shpenzimi/aseti, Db 1400 TVSH e zbritshme dhe Kr 2100 Furnitorët.'}
          {items.length > 0 && (isSale
            ? ' Rreshtat me mall e nxjerrin nga magazina me koston mesatare: Db 5100 Kosto e mallit të shitur, Kr 1300 Stoqet.'
            : ' Rreshtat me mall hyjnë në magazinë dhe postohen te llogaria e stokut të artikullit.')}
          {' '}Pas kësaj nuk ndryshohet, vetëm anulohet.
        </p>
      )}
    </div>
  );
}
