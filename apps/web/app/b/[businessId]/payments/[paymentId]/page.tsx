'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, type InvoiceSummary, type Payment } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const cents = (v: string) => Math.round(Number((v || '0').replace(',', '.')) * 100);

export default function PaymentPage() {
  const { businessId, paymentId } = useParams<{ businessId: string; paymentId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const url = `/businesses/${businessId}/payments/${paymentId}`;
  const [p, setP] = useState<Payment>();
  const [open, setOpen] = useState<InvoiceSummary[]>([]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const pay = await api<Payment>(url);
    setP(pay);
    if (pay.status === 'posted' && Number(pay.unallocated) > 0) {
      setOpen(await api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?kind=${pay.kind === 'receipt' ? 'sale' : 'purchase'}&open=true&partnerId=${pay.partnerId}`));
    } else setOpen([]);
    setAlloc({});
  }, [url, businessId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!p) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;
  const receipt = p.kind === 'receipt';
  const newAlloc = Object.entries(alloc).filter(([, v]) => cents(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/b/${businessId}/payments?kind=${p.kind}`} className="text-sm text-blue-700 hover:underline">← Pagesat</Link>
        {p.status === 'posted' && can('payments.cancel') && (
          <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>Anulo pagesën</button>
        )}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {cancelling && (
        <div className="card space-y-3 border-red-200">
          <p className="text-sm text-slate-700">Anulimi bën storno të regjistrimit dhe i hap sërish faturat që kjo pagesë i kishte mbyllur.</p>
          <div>
            <label className="label" htmlFor="reason">Arsyeja</label>
            <input className="input" id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button className="btn bg-red-700 hover:bg-red-800" disabled={busy || reason.trim().length < 3}
            onClick={() => run(async () => { await api(`${url}/cancel`, { method: 'POST', json: { reason } }); setCancelling(false); })}>
            Konfirmo anulimin
          </button>
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{receipt ? 'Arkëtim' : 'Pagesë'} · {eur(p.amount)} €</h1>
            <p className="text-sm text-slate-600">{p.date} · {receipt ? 'nga' : 'te'} {p.partnerName} · {p.moneyAccountCode} {p.moneyAccountName}</p>
            {p.reference && <p className="text-sm text-slate-600">Referenca: {p.reference}</p>}
            {p.notes && <p className="text-sm text-slate-600">{p.notes}</p>}
          </div>
          <span className={`rounded px-2 py-0.5 text-xs ${p.status === 'posted' ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-600'}`}>
            {p.status === 'posted' ? 'Postuar' : 'Anuluar'}
          </span>
        </div>
        {p.status === 'cancelled' && p.cancelReason && <p className="rounded-md bg-slate-100 p-3 text-sm">Anuluar: {p.cancelReason}</p>}
        <table className="table">
          <thead><tr><th>Fatura</th><th className="w-28">Data</th><th className="num w-32">Totali</th><th className="num w-32">Mbyllur</th></tr></thead>
          <tbody>
            {p.allocations.map((a) => (
              <tr key={a.id}>
                <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${a.invoiceId}`}>{a.number}</Link></td>
                <td className="tabular-nums">{a.issueDate}</td>
                <td className="num">{eur(a.grossTotal)}</td>
                <td className="num">{eur(a.amount)}</td>
              </tr>
            ))}
            {p.allocations.length === 0 && <tr><td colSpan={4} className="text-center text-slate-500">Nuk është lidhur me asnjë faturë.</td></tr>}
          </tbody>
        </table>
        {p.status === 'posted' && Number(p.unallocated) > 0 && (
          <p className="text-sm text-amber-700">Pa lidhur (avans): {eur(p.unallocated)} €</p>
        )}
      </div>

      {p.status === 'posted' && Number(p.unallocated) > 0 && open.length > 0 && can('payments.create') && (
        <div className="card space-y-3">
          <h2 className="font-semibold">Lidh avansin me fatura</h2>
          <table className="table">
            <thead><tr><th>Nr.</th><th className="w-28">Data</th><th className="num w-32">Mbetja</th><th className="num w-40">Lidh</th></tr></thead>
            <tbody>
              {open.map((inv) => (
                <tr key={inv.id}>
                  <td>{inv.number}</td>
                  <td className="tabular-nums">{inv.issueDate}</td>
                  <td className="num">{eur(inv.balance)}</td>
                  <td><input className="input num" inputMode="decimal" aria-label={`Lidh me ${inv.number}`} value={alloc[inv.id] ?? ''} onChange={(e) => setAlloc((x) => ({ ...x, [inv.id]: e.target.value }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn" disabled={busy || newAlloc.length === 0}
            onClick={() => run(() => api(`${url}/allocations`, { method: 'POST', json: { allocations: newAlloc } }))}>
            Ruaj lidhjet
          </button>
        </div>
      )}
    </div>
  );
}
