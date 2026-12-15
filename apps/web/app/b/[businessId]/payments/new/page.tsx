'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, eur, type Account, type InvoiceSummary, type Partner, type Payment, type PaymentKind } from '@/lib/api';

const today = () => new Date().toISOString().slice(0, 10);
const cents = (v: string) => Math.round(Number((v || '0').replace(',', '.')) * 100);

export default function NewPaymentPage() {
  return (
    <Suspense>
      <NewPayment />
    </Suspense>
  );
}

function NewPayment() {
  const { businessId } = useParams<{ businessId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const kind: PaymentKind = search.get('kind') === 'disbursement' ? 'disbursement' : 'receipt';
  const receipt = kind === 'receipt';
  const presetInvoice = search.get('invoiceId');

  const [partners, setPartners] = useState<Partner[]>([]);
  const [moneyAccounts, setMoneyAccounts] = useState<Account[]>([]);
  const [partnerId, setPartnerId] = useState(search.get('partnerId') ?? '');
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [moneyAccountId, setMoneyAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [open, setOpen] = useState<InvoiceSummary[]>([]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      api<Partner[]>(`/businesses/${businessId}/partners?kind=${receipt ? 'customer' : 'supplier'}`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
    ]).then(([p, a]) => {
      setPartners(p.filter((x) => x.isActive));
      const money = a.filter((x) => x.type === 'asset' && x.isPostable && x.isActive && x.code.startsWith('11'));
      setMoneyAccounts(money);
      setMoneyAccountId((money.find((x) => x.code === '1110') ?? money[0])?.id ?? '');
    }, (e) => setError(e.message));
  }, [businessId, receipt]);

  useEffect(() => {
    if (!partnerId) return setOpen([]);
    api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?kind=${receipt ? 'sale' : 'purchase'}&open=true&partnerId=${partnerId}`).then((rows) => {
      const sorted = [...rows].sort((a, b) => a.issueDate.localeCompare(b.issueDate));
      setOpen(sorted);
      const pre = sorted.find((r) => r.id === presetInvoice);
      if (pre) {
        setAlloc({ [pre.id]: pre.balance });
        setAmount((a) => a || pre.balance);
      } else setAlloc({});
    }, (e) => setError(e.message));
  }, [businessId, partnerId, receipt, presetInvoice]);

  const allocated = useMemo(() => Object.values(alloc).reduce((s, v) => s + cents(v), 0), [alloc]);
  const rest = cents(amount) - allocated;

  /** Shpërndan shumën te faturat më të vjetra. */
  function autoAllocate() {
    let left = cents(amount);
    const next: Record<string, string> = {};
    for (const inv of open) {
      if (left <= 0) break;
      const take = Math.min(left, cents(inv.balance));
      next[inv.id] = (take / 100).toFixed(2);
      left -= take;
    }
    setAlloc(next);
  }

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const allocations = Object.entries(alloc).filter(([, v]) => cents(v) > 0).map(([invoiceId, v]) => ({ invoiceId, amount: v }));
      const p = await api<Payment>(`/businesses/${businessId}/payments`, {
        method: 'POST',
        json: { kind, partnerId, date, amount, moneyAccountId, reference: reference || undefined, notes: notes || undefined, allocations },
      });
      router.replace(`/b/${businessId}/payments/${p.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ready = partnerId && moneyAccountId && cents(amount) > 0 && rest >= 0;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{receipt ? 'Arkëtim nga klienti' : 'Pagesë te furnitori'}</h1>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card grid gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="partner">{receipt ? 'Klienti' : 'Furnitori'}</label>
          <select className="input" id="partner" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">Zgjidh…</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="date">Data</label>
          <input className="input" id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="amount">Shuma (€)</label>
          <input className="input num" id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="money">{receipt ? 'U arkëtua në' : 'U pagua nga'}</label>
          <select className="input" id="money" value={moneyAccountId} onChange={(e) => setMoneyAccountId(e.target.value)}>
            {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="ref">Referenca (nr. i transferit, kuponit)</label>
          <input className="input" id="ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="notes">Shënime</label>
          <input className="input" id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      {partnerId && (
        <div className="card p-0">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="font-semibold">Faturat e papaguara</h2>
            {open.length > 0 && <button className="btn-secondary" disabled={!cents(amount)} onClick={autoAllocate}>Shpërndaj te më të vjetrat</button>}
          </div>
          <table className="table">
            <thead>
              <tr><th className="w-32">Nr.</th><th className="w-28">Data</th><th className="num">Totali</th><th className="num">Mbetja</th><th className="num w-40">Paguhet tani</th></tr>
            </thead>
            <tbody>
              {open.map((inv) => (
                <tr key={inv.id}>
                  <td className="tabular-nums">{inv.number}</td>
                  <td className="tabular-nums">{inv.issueDate}</td>
                  <td className="num">{eur(inv.grossTotal)}</td>
                  <td className="num">{eur(inv.balance)}</td>
                  <td>
                    <input className="input num" inputMode="decimal" aria-label={`Paguhet për ${inv.number}`} value={alloc[inv.id] ?? ''}
                      onChange={(e) => setAlloc((a) => ({ ...a, [inv.id]: e.target.value }))} />
                  </td>
                </tr>
              ))}
              {open.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500">Ky partner nuk ka fatura të papaguara. Pagesa ruhet si avans.</td></tr>}
            </tbody>
          </table>
          <div className="flex justify-end gap-6 px-4 py-3 text-sm">
            <span>Lidhur me fatura: <b className="tabular-nums">{eur(allocated / 100)}</b></span>
            <span className={rest < 0 ? 'text-red-700' : rest > 0 ? 'text-amber-700' : 'text-green-700'}>
              {rest < 0 ? `Tejkalon shumën me ${eur(-rest / 100)}` : `Pa lidhur (avans): ${eur(rest / 100)}`}
            </span>
          </div>
        </div>
      )}

      <div className="flex gap-3">
        <button className="btn" disabled={busy || !ready} onClick={save}>{receipt ? 'Regjistro arkëtimin' : 'Regjistro pagesën'}</button>
      </div>
      <p className="text-xs text-slate-500">
        {receipt ? 'Postohet: Db arka/banka, Kr 1200 Klientët.' : 'Postohet: Db 2100 Furnitorët, Kr arka/banka.'} Pagesa e regjistruar nuk ndryshohet, vetëm anulohet.
      </p>
    </div>
  );
}
