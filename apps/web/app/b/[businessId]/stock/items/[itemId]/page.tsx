'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, qty, type StockCard, type Warehouse } from '@/lib/api';

/** Kartela e artikullit: çdo hyrje dhe dalje me gjendjen pas saj. */
export default function ItemCardPage() {
  const { businessId, itemId } = useParams<{ businessId: string; itemId: string }>();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [card, setCard] = useState<StockCard>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Warehouse[]>(`/businesses/${businessId}/warehouses`).then(setWarehouses, (e) => setError(e.message));
  }, [businessId]);

  useEffect(() => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (warehouseId) q.set('warehouseId', warehouseId);
    api<StockCard>(`/businesses/${businessId}/items/${itemId}/card?${q}`).then(setCard, (e) => setError(e.message));
  }, [businessId, itemId, from, to, warehouseId]);

  const unit = card?.item.unit ?? '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/b/${businessId}/stock`} className="text-sm text-blue-700 hover:underline">← Stoku</Link>
        <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
      </div>
      <div>
        <h1 className="text-2xl font-semibold">Kartela e artikullit</h1>
        {card && <p className="text-slate-600">{card.item.code} · {card.item.name} ({card.item.unit})</p>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <div>
          <label className="label" htmlFor="from">Nga</label>
          <input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="to">Deri</label>
          <input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="wh">Magazina</label>
          <select className="input" id="wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">Të gjitha</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
      </div>
      <p className="hidden text-sm print:block">Periudha: {from || 'fillimi'} – {to || 'sot'}</p>

      {card && (
        <div className="card overflow-x-auto p-0">
          <table className="table min-w-[900px]">
            <thead>
              <tr>
                <th className="w-24">Data</th><th>Dokumenti</th><th className="num w-24">Hyrje</th><th className="num w-24">Dalje</th>
                <th className="num w-24">Kostoja/njësi</th><th className="num w-28">Vlera</th><th className="num w-28">Gjendja</th><th className="num w-28">Vlera e gjendjes</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-slate-50 font-medium">
                <td colSpan={6}>Gjendja fillestare</td>
                <td className="num">{qty(card.opening.quantity)} {unit}</td>
                <td className="num">{eur(card.opening.value)}</td>
              </tr>
              {card.moves.map((m) => {
                const href = m.invoiceId ? `/b/${businessId}/invoices/${m.invoiceId}` : m.documentId ? `/b/${businessId}/stock/documents/${m.documentId}` : null;
                return (
                  <tr key={m.id} className={m.isReversal ? 'text-slate-500' : ''}>
                    <td className="tabular-nums">{m.date}</td>
                    <td>
                      {m.sourceLabel}{' '}
                      {href && m.reference && <Link href={href} className="text-blue-700 hover:underline">{m.reference}</Link>}
                      {m.partnerName && <span className="text-slate-500"> · {m.partnerName}</span>}
                      {warehouses.length > 1 && <span className="block text-xs text-slate-500">{m.warehouseName}</span>}
                    </td>
                    <td className="num">{m.quantityIn ? qty(m.quantityIn) : ''}</td>
                    <td className="num">{m.quantityOut ? qty(m.quantityOut) : ''}</td>
                    <td className="num">{m.unitCost ? eur(m.unitCost) : ''}</td>
                    <td className="num">{eur(m.value)}</td>
                    <td className="num">{qty(m.balanceQuantity)}</td>
                    <td className="num">{eur(m.balanceValue)}</td>
                  </tr>
                );
              })}
              {card.moves.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka lëvizje në këtë periudhë.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={6}>Gjendja përfundimtare</td>
                <td className="num">{qty(card.closing.quantity)} {unit}</td>
                <td className="num">{eur(card.closing.value)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500 print:hidden">
        Daljet vlerësohen me koston mesatare të ponderuar të magazinës në datën e daljes. Anulimet shfaqen si lëvizje të kundërta.
      </p>
    </div>
  );
}
