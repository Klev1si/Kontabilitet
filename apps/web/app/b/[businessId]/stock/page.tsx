'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, qty, type StockBalances, type Warehouse } from '@/lib/api';
import { ReportTabs, STOCK_TABS } from '@/components/report-tabs';

/** Gjendja e magazinës në një datë, me krahasimin me llogarinë e stokut në libër. */
export default function StockBalancesPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [date, setDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [all, setAll] = useState(false);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [data, setData] = useState<StockBalances>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Warehouse[]>(`/businesses/${businessId}/warehouses`).then(setWarehouses, (e) => setError(e.message));
  }, [businessId]);

  useEffect(() => {
    const q = new URLSearchParams();
    if (date) q.set('date', date);
    if (warehouseId) q.set('warehouseId', warehouseId);
    if (all) q.set('all', 'true');
    api<StockBalances>(`/businesses/${businessId}/stock/balances?${q}`).then(setData, (e) => setError(e.message));
  }, [businessId, date, warehouseId, all]);

  const multi = warehouses.length > 1 && !warehouseId;
  const diff = Number(data?.ledger?.difference ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Stoku i mallrave</h1>
        <button className="btn-secondary print:hidden" onClick={() => window.print()}>Printo</button>
      </div>
      <ReportTabs tabs={STOCK_TABS} />
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <div>
          <label className="label" htmlFor="date">Gjendja më</label>
          <input className="input" id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="wh">Magazina</label>
          <select className="input" id="wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">Të gjitha</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Shfaq edhe artikujt pa gjendje
        </label>
      </div>
      <p className="hidden text-sm print:block">
        Gjendja më {date || 'sot'}{warehouseId ? ` · ${warehouses.find((w) => w.id === warehouseId)?.name}` : ''}
      </p>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-28">Kodi</th><th>Artikulli</th><th className="num w-32">Sasia</th>
              <th className="num w-32">Kostoja mesatare</th><th className="num w-32">Vlera</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((r) => (
              <tr key={r.itemId}>
                <td className="tabular-nums">{r.code}</td>
                <td>
                  <Link href={`/b/${businessId}/stock/items/${r.itemId}`} className="text-blue-700 hover:underline">{r.name}</Link>
                  {r.belowMinimum && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">nën minimumin ({qty(r.minQuantity!)})</span>
                  )}
                  {multi && r.warehouses.length > 0 && (
                    <span className="block text-xs text-slate-500">
                      {r.warehouses.map((w) => `${w.name}: ${qty(w.quantity)}`).join(' · ')}
                    </span>
                  )}
                </td>
                <td className="num">{qty(r.quantity)} {r.unit}</td>
                <td className="num">{r.averageCost ? eur(r.averageCost) : '—'}</td>
                <td className="num">{eur(r.value)}</td>
              </tr>
            ))}
            {data && data.items.length === 0 && (
              <tr>
                <td colSpan={5} className="text-center text-slate-500">
                  Nuk ka mall në magazinë. Shto artikujt te <Link href={`/b/${businessId}/stock/items`} className="text-blue-700 hover:underline">Artikujt</Link>,
                  pastaj regjistro gjendjen fillestare ose faturat e blerjes me artikuj.
                </td>
              </tr>
            )}
          </tbody>
          {data && data.items.length > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={4}>Vlera e stokut</td>
                <td className="num">{eur(data.totalValue)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {data?.ledger && (
        <div className={`card text-sm ${diff === 0 ? '' : 'border-amber-300 bg-amber-50'}`}>
          <h2 className="mb-2 font-semibold">Krahasimi me librin kryesor</h2>
          <dl className="grid max-w-md grid-cols-2 gap-y-1">
            {data.ledger.accounts.map((a) => (
              <div key={a.code} className="contents">
                <dt>{a.code} · {a.name}</dt><dd className="num">{eur(a.balance)}</dd>
              </div>
            ))}
            <dt>Vlera e stokut sipas artikujve</dt><dd className="num">{eur(data.totalValue)}</dd>
            <dt className="font-medium">Diferenca</dt><dd className="num font-medium">{eur(data.ledger.difference)}</dd>
          </dl>
          <p className="mt-2 text-slate-600">
            {diff === 0
              ? 'Llogaria e stokut në libër përputhet me gjendjen e magazinës.'
              : 'Diferenca vjen nga regjistrimet manuale ose faturat pa artikuj te llogaria e stokut. Regjistro ato me artikuj, ose rregullo gjendjen me një dokument stoku.'}
          </p>
        </div>
      )}
    </div>
  );
}
