'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, qty, STOCK_DOCUMENT_KIND, type StockDocument } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

export default function StockDocumentPage() {
  const { businessId, documentId } = useParams<{ businessId: string; documentId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [doc, setDoc] = useState<StockDocument>();
  const [error, setError] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const url = `/businesses/${businessId}/stock/documents/${documentId}`;
  const load = useCallback(() => api<StockDocument>(url).then(setDoc, (e) => setError(e.message)), [url]);
  useEffect(() => {
    load();
  }, [load]);

  async function cancel() {
    setBusy(true);
    setError(undefined);
    try {
      setDoc(await api<StockDocument>(`${url}/cancel`, { method: 'POST', json: { reason } }));
      setCancelling(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!doc) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;
  const total = doc.lines.reduce((s, l) => s + Number(l.value), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/b/${businessId}/stock/documents`} className="text-sm text-blue-700 hover:underline">← Dokumentet e stokut</Link>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
          {canManage && doc.status === 'posted' && <button className="btn-secondary" onClick={() => setCancelling((c) => !c)}>Anulo</button>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {cancelling && (
        <div className="card space-y-3 print:hidden">
          <p className="text-sm">Anulimi shton lëvizje të kundërta në magazinë dhe storno të regjistrimit kontabël.</p>
          <input className="input" placeholder="Arsyeja e anulimit" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" disabled={busy || reason.trim().length < 3} onClick={cancel}>Konfirmo anulimin</button>
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{STOCK_DOCUMENT_KIND[doc.kind]} {doc.number}</h1>
            <p className="text-slate-600">
              {doc.date} · {doc.warehouseName}{doc.toWarehouseName ? ` → ${doc.toWarehouseName}` : ''}
            </p>
            {doc.notes && <p className="text-sm text-slate-600">{doc.notes}</p>}
          </div>
          {doc.status === 'cancelled' && (
            <span className="rounded bg-slate-200 px-2 py-1 text-sm text-slate-600">Anuluar{doc.cancelReason ? `: ${doc.cancelReason}` : ''}</span>
          )}
        </div>
        <table className="table">
          <thead>
            <tr><th className="w-28">Kodi</th><th>Artikulli</th><th className="num w-28">Sasia</th><th className="num w-28">Kostoja/njësi</th><th className="num w-28">Vlera</th></tr>
          </thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i}>
                <td className="tabular-nums">{l.code}</td>
                <td><Link href={`/b/${businessId}/stock/items/${l.itemId}`} className="text-blue-700 hover:underline print:text-inherit">{l.name}</Link></td>
                <td className="num">{qty(l.quantity)} {l.unit}</td>
                <td className="num">{eur(l.unitCost)}</td>
                <td className="num">{eur(l.value)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold"><td colSpan={4}>Totali</td><td className="num">{eur(total)}</td></tr>
          </tfoot>
        </table>
        <div className="text-sm text-slate-600 print:hidden">
          {doc.counterAccount && <p>Kundërpartia: {doc.counterAccount.code} · {doc.counterAccount.name}</p>}
          {doc.journalEntryId ? (
            <p>
              Regjistrimi kontabël: <Link href={`/b/${businessId}/journal`} className="text-blue-700 hover:underline">shiko te Regjistrimet</Link>
              {doc.cancelEntryId && ' · stornuar'}
            </p>
          ) : doc.kind === 'transfer' ? <p>Transferimi nuk ka regjistrim kontabël.</p> : null}
        </div>
      </div>
    </div>
  );
}
