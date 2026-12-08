'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur, qty } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { useQueryParams } from '../../../reports/shell';
import type { ItemCard, Warehouse } from '@/lib/inventory';
import { useCan } from '@/components/business-context';
import { Recipe } from './recipe';

const yearStart = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);

function Card() {
  const { businessId, itemId } = useParams<{ businessId: string; itemId: string }>();
  const business = useBusiness();
  const can = useCan();
  const [q, setQ] = useQueryParams({ from: yearStart(), to: today(), wh: '' });
  const [card, setCard] = useState<ItemCard>();
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => { api<Warehouse[]>(`/businesses/${businessId}/inventory/warehouses`).then(setWarehouses, () => {}); }, [businessId]);
  useEffect(() => {
    api<ItemCard>(`/businesses/${businessId}/inventory/items/${itemId}/card?from=${q.from}&to=${q.to}${q.wh ? `&warehouseId=${q.wh}` : ''}`)
      .then(setCard, (e) => setError(e.message));
  }, [businessId, itemId, q.from, q.to, q.wh]);

  const whName = warehouses.find((w) => w.id === q.wh)?.name;
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/inventory`}>← Artikujt</Link>
        <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
      </div>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="hidden text-sm print:block">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</p>
          <h1 className="text-2xl font-semibold">Kartela e artikullit{card && ` · ${card.item.code} ${card.item.name}`}</h1>
          <p className="text-sm text-slate-600">{q.from} – {q.to}{whName ? ` · ${whName}` : ' · të gjitha magazinat'}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <div><label className="label" htmlFor="c-from">Nga</label><input id="c-from" className="input" type="date" value={q.from} onChange={(e) => e.target.value && setQ({ from: e.target.value })} /></div>
          <div><label className="label" htmlFor="c-to">Deri</label><input id="c-to" className="input" type="date" value={q.to} onChange={(e) => e.target.value && setQ({ to: e.target.value })} /></div>
          {warehouses.length > 1 && (
            <div>
              <label className="label" htmlFor="c-wh">Magazina</label>
              <select id="c-wh" className="input" value={q.wh} onChange={(e) => setQ({ wh: e.target.value })}>
                <option value="">Të gjitha</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
        </div>
      </header>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <Recipe businessId={businessId} itemId={itemId} canManage={can('inventory.manage')} />
      {card && (
        <div className="card overflow-x-auto p-0 print:border-0 print:shadow-none">
          <table className="table min-w-[920px] print:min-w-0 print:text-xs">
            <thead>
              <tr>
                <th className="w-24">Data</th><th className="w-28">Dokumenti</th><th>Përshkrimi</th><th className="w-32">Magazina</th>
                <th className="w-24 num">Hyrje</th><th className="w-24 num">Dalje</th><th className="w-28 num">Vlera</th><th className="w-24 num">Gjendja</th><th className="w-28 num">Vlera e gjendjes</th>
              </tr>
            </thead>
            <tbody>
              <tr className="text-slate-600">
                <td /><td /><td>Gjendja fillestare</td><td /><td /><td /><td />
                <td className="num">{qty(card.opening.quantity)}</td><td className="num">{eur(card.opening.value)}</td>
              </tr>
              {card.lines.map((l) => {
                const n = Number(l.quantity);
                return (
                  <tr key={l.seq} className={l.reversal ? 'text-slate-500' : ''}>
                    <td className="tabular-nums">{l.date}</td>
                    <td><Link className="whitespace-nowrap text-blue-700 hover:underline" href={`/b/${businessId}/inventory/${l.documentId}`}>{l.number}</Link></td>
                    <td>{l.reversal && 'Anulim · '}{l.kindLabel}<div className="text-xs text-slate-500">{l.description}</div></td>
                    <td>{l.warehouseName}</td>
                    <td className="num">{n > 0 ? qty(n) : ''}</td><td className="num">{n < 0 ? qty(-n) : ''}</td>
                    <td className="num">{eur(l.value)}</td>
                    <td className="num">{qty(l.balanceQuantity)}</td><td className="num">{eur(l.balanceValue)}</td>
                  </tr>
                );
              })}
              <tr className="border-t-2 border-slate-300 font-semibold">
                <td /><td /><td>Gjendja përfundimtare ({card.item.unit})</td><td /><td /><td /><td />
                <td className="num">{qty(card.closing.quantity)}</td><td className="num">{eur(card.closing.value)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function ItemCardPage() {
  return <Suspense><Card /></Suspense>;
}
