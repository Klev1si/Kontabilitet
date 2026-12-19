'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, qty } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import type { StockDoc } from '@/lib/inventory';

export default function StockDocPage() {
  const { businessId, docId } = useParams<{ businessId: string; docId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [doc, setDoc] = useState<StockDoc>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<StockDoc>(`/businesses/${businessId}/inventory/documents/${docId}`).then(setDoc, (e) => setError(e.message));
  }, [businessId, docId]);

  async function cancel() {
    if (!doc) return;
    const date = prompt(`Anulo ${doc.number}? Lëvizjet kthehen dhe regjistrimi stornohet. Data e anulimit (nëse muaji është mbyllur, jep një datë të hapur):`, doc.date);
    if (!date) return;
    setError(undefined);
    try {
      setDoc(await api<StockDoc>(`/businesses/${businessId}/inventory/documents/${docId}/cancel`, { method: 'POST', json: { date } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!doc) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const posted = doc.status === 'posted';
  const manual = !doc.invoiceId && !doc.couponId && !doc.creditNoteId;
  const lines = doc.lines.filter((l) => !l.reversal && (doc.kind !== 'transfer' || Number(l.quantity) < 0));
  const total = lines.reduce((s, l) => s + Math.abs(Number(l.value)), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/inventory?tab=documents`}>← Dokumentet</Link>
        <div className="flex gap-2">
          {doc.invoiceId && <Link className="btn-secondary" href={`/b/${businessId}/invoices/${doc.invoiceId}`}>Fatura</Link>}
          {doc.couponId && <Link className="btn-secondary" href={`/b/${businessId}/fiscal/${doc.couponId}`}>Kuponi</Link>}
          {doc.creditNoteId && <Link className="btn-secondary" href={`/b/${businessId}/credit-notes/${doc.creditNoteId}`}>Nota e kreditit</Link>}
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
          {posted && manual && canManage && <button className="btn-secondary text-red-700!" onClick={cancel}>Anulo</button>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}
      {!posted && <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">Ky dokument është anuluar më {doc.cancelDate} (lëvizjet u kthyen, regjistrimi u stornua).</p>}
      {posted && !manual && <p className="text-sm text-slate-500 print:hidden">Krijuar nga {doc.invoiceId ? 'fatura' : doc.creditNoteId ? 'nota e kreditit' : 'kuponi fiskal'}; anulohet bashkë me {doc.invoiceId ? 'faturën' : doc.creditNoteId ? 'notën' : 'kuponin'}.</p>}

      <header>
        <p className="text-sm text-slate-600">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</p>
        <h1 className="text-2xl font-semibold">{doc.kindLabel} · {doc.number}</h1>
        <p className="text-sm text-slate-600">
          Data {doc.date} · {doc.warehouseName}{doc.toWarehouseName && ` → ${doc.toWarehouseName}`}
          {doc.counterpart && ` · kundrejt ${doc.counterpart.code} ${doc.counterpart.name}`}
        </p>
        <p className="mt-1">{doc.description}</p>
      </header>

      <div className="card overflow-x-auto p-0 print:border-0 print:shadow-none">
        <table className="table min-w-[640px] print:min-w-0">
          <thead>
            <tr><th className="w-8">Nr.</th><th className="w-28">Kodi</th><th>Artikulli</th><th className="w-16">Njësia</th><th className="w-28 num">Sasia</th><th className="w-28 num">Kosto/njësi</th><th className="w-28 num">Vlera</th></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{i + 1}</td><td className="tabular-nums">{l.code}</td>
                <td><Link className="hover:underline" href={`/b/${businessId}/inventory/items/${l.itemId}`}>{l.name}</Link></td>
                <td>{l.unit}</td>
                <td className="num">{doc.kind === 'transfer' ? qty(-Number(l.quantity)) : qty(l.quantity)}</td>
                <td className="num">{eur(l.unitCost)}</td>
                <td className="num">{doc.kind === 'transfer' ? eur(-Number(l.value)) : eur(l.value)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-slate-300 font-semibold">
              <td /><td /><td>Gjithsej</td><td /><td /><td /><td className="num">{eur(total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="hidden grid-cols-3 gap-12 pt-12 text-sm print:grid">
        <div className="border-t border-slate-400 pt-1">Dorëzoi</div>
        <div className="border-t border-slate-400 pt-1">Pranoi</div>
        <div className="border-t border-slate-400 pt-1">Miratoi</div>
      </div>
    </div>
  );
}
