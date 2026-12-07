'use client';

import { useEffect, useState } from 'react';
import { api, eur, qty } from '@/lib/api';
import type { Item, Recipe as RecipeData } from '@/lib/inventory';

type Row = { itemId: string; quantity: string };

/**
 * Receta (pjata në restorant) ose norma e prodhimit (produkti në fabrikë): përbërësit për 1 njësi,
 * me koston e sotme sipas kostos mesatare dhe marzhin ndaj çmimit të shitjes.
 */
export function Recipe({ businessId, itemId, canManage }: { businessId: string; itemId: string; canManage: boolean }) {
  const [data, setData] = useState<RecipeData>();
  const [items, setItems] = useState<Item[]>([]);
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const base = `/businesses/${businessId}/inventory/items/${itemId}/components`;

  useEffect(() => {
    api<RecipeData>(base).then(setData, (e) => setError(e.message));
    api<Item[]>(`/businesses/${businessId}/inventory/items`).then(setItems, () => undefined);
  }, [base, businessId]);

  if (!data) return error ? <p className="text-sm text-red-700">{error}</p> : null;
  const recipe = data.kind === 'recipe';
  const choices = items.filter((i) => i.kind === 'stock' && i.active && i.id !== itemId);
  const unit = items.find((i) => i.id === itemId)?.unit ?? 'njësi';
  // Kosto e parë gjatë ndryshimit, me koston mesatare të artikujve
  const preview = rows?.reduce((s, r) => s + Number(r.quantity.replace(',', '.') || 0) * Number(items.find((i) => i.id === r.itemId)?.avgCost ?? 0), 0);

  const save = async () => {
    setError(undefined);
    try {
      setData(await api<RecipeData>(base, { method: 'PUT', json: { components: rows!.filter((r) => r.itemId).map((r) => ({ itemId: r.itemId, quantity: r.quantity.replace(',', '.') })) } }));
      setRows(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!recipe && !data.components.length && !rows && !canManage) return null;

  return (
    <div className="card overflow-x-auto p-0 print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4 pb-2">
        <div>
          <h2 className="font-medium">{recipe ? 'Receta' : 'Norma e prodhimit'}</h2>
          <p className="text-sm text-slate-600">
            {recipe
              ? `Përbërësit për 1 ${unit}. Pjata nuk ka stok: kur shitet me faturë ose kupon, përbërësit dalin nga magazina dhe kosto e tyre shkon në 5100.`
              : `Lëndët për 1 ${unit}. Me “Prodhim” përbërësit dalin me koston mesatare dhe produkti hyn në stok me koston e tyre.`}
          </p>
        </div>
        {canManage && !rows && (
          <button className="btn-secondary" onClick={() => setRows(data.components.length ? data.components.map((c) => ({ itemId: c.itemId, quantity: String(Number(c.quantity)) })) : [{ itemId: '', quantity: '' }])}>
            {data.components.length ? 'Ndrysho' : recipe ? 'Shto recetën' : 'Shto normën'}
          </button>
        )}
      </div>
      {rows ? (
        <div className="space-y-3 p-4 pt-2">
          <table className="table min-w-[560px]">
            <thead><tr><th>Përbërësi</th><th className="w-36 num">Sasia për 1 {unit}</th><th className="w-28 num">Kosto</th><th className="w-12" /></tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const it = items.find((x) => x.id === r.itemId);
                return (
                  <tr key={i}>
                    <td>
                      <select className="input" aria-label={`Përbërësi ${i + 1}`} value={r.itemId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)))}>
                        <option value="">Zgjidh artikullin…</option>
                        {choices.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name} ({c.unit})</option>)}
                      </select>
                    </td>
                    <td><input className="input text-right" inputMode="decimal" aria-label={`Sasia ${i + 1}`} value={r.quantity} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></td>
                    <td className="num text-slate-600">{it?.avgCost && r.quantity ? eur(Number(r.quantity.replace(',', '.')) * Number(it.avgCost)) : '—'}</td>
                    <td><button className="text-slate-400 hover:text-red-600" aria-label="Hiq përbërësin" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td className="text-right font-medium">Kosto për 1 {unit}</td><td /><td className="num font-medium">{eur(preview ?? 0)}</td><td /></tr></tfoot>
          </table>
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setRows([...rows, { itemId: '', quantity: '' }])}>+ Përbërës</button>
            <button className="btn" onClick={save}>Ruaj</button>
            <button className="btn-secondary" onClick={() => setRows(undefined)}>Anulo</button>
          </div>
        </div>
      ) : data.components.length ? (
        <table className="table min-w-[560px]">
          <thead><tr><th>Përbërësi</th><th className="w-32 num">Sasia</th><th className="w-32 num">Kosto mes.</th><th className="w-28 num">Kosto</th></tr></thead>
          <tbody>
            {data.components.map((c) => (
              <tr key={c.itemId}>
                <td>{c.code} · {c.name}</td>
                <td className="num">{qty(c.quantity)} {c.unit}</td>
                <td className="num">{c.avgCost ? eur(c.avgCost) : <span className="text-amber-700">pa stok</span>}</td>
                <td className="num">{eur(c.cost)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={3} className="text-right font-medium">Kosto për 1 {unit}</td><td className="num font-medium">{eur(data.cost)}</td></tr>
            {Number(data.salePriceNet) > 0 && (
              <tr>
                <td colSpan={3} className="text-right text-slate-600">Çmimi pa TVSH {eur(data.salePriceNet)} · marzhi{data.marginPct !== null ? ` ${String(data.marginPct).replace('.', ',')}%` : ''}</td>
                <td className={`num font-medium ${Number(data.margin) < 0 ? 'text-red-700' : ''}`}>{eur(data.margin)}</td>
              </tr>
            )}
          </tfoot>
        </table>
      ) : (
        <p className="p-4 pt-0 text-sm text-slate-500">{recipe ? 'Pa recetë: pjata shitet pa nxjerrë përbërës nga magazina.' : 'Pa normë.'}</p>
      )}
      {data.missingCost && !rows && <p className="px-4 pb-4 text-xs text-amber-800">Disa përbërës nuk kanë stok: kosto e tyre llogaritet kur të blihen.</p>}
    </div>
  );
}
