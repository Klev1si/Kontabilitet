'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, eur, qty, type Account } from '@/lib/api';
import type { Item, Recipe, Warehouse } from '@/lib/inventory';

const today = () => new Date().toISOString().slice(0, 10);
const num = (v: string) => Number((v || '0').replace(',', '.'));

/** Prodhimi: produkti me normë, sasia, përbërësit (sipas normës, të ndryshueshëm) dhe kosto shtesë e punës. */
export function ProductionForm({ businessId, warehouses, items, accounts, onCancel, onDone }: {
  businessId: string; warehouses: Warehouse[]; items: Item[]; accounts: Account[]; onCancel: () => void; onDone: (d: { id: string }) => void;
}) {
  const active = warehouses.filter((w) => w.active);
  const products = items.filter((i) => i.kind === 'stock' && i.active && i.components > 0);
  const [itemId, setItemId] = useState(products[0]?.id ?? '');
  const [quantity, setQuantity] = useState('');
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState(active.find((w) => w.isDefault)?.id ?? active[0]?.id ?? '');
  const [bom, setBom] = useState<Recipe>();
  const [used, setUsed] = useState<Record<string, string>>({});
  const [extraCost, setExtraCost] = useState('');
  const costAccounts = useMemo(() => accounts.filter((a) => a.isPostable && a.isActive && a.type === 'expense'), [accounts]);
  const [extraAccountId, setExtraAccountId] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => { setExtraAccountId((x) => x || costAccounts.find((a) => a.code === '5200')?.id || ''); }, [costAccounts]);
  useEffect(() => {
    if (!itemId) return;
    api<Recipe>(`/businesses/${businessId}/inventory/items/${itemId}/components`).then(setBom, (e) => setError(e.message));
  }, [businessId, itemId]);
  // Sasitë e përbërësve ndjekin normën derisa përdoruesi t'i ndryshojë
  useEffect(() => {
    if (bom) setUsed(Object.fromEntries(bom.components.map((c) => [c.itemId, quantity ? String(Math.round(num(quantity) * Number(c.quantity) * 1000) / 1000) : ''])));
  }, [bom, quantity]);

  const product = items.find((i) => i.id === itemId);
  const lines = bom?.components.map((c) => ({ ...c, used: used[c.itemId] ?? '', stock: items.find((i) => i.id === c.itemId) })) ?? [];
  const materials = lines.reduce((s, l) => s + num(l.used) * Number(l.stock?.avgCost ?? 0), 0);
  const total = materials + num(extraCost);
  const short = lines.filter((l) => num(l.used) > Number(l.stock?.totalQuantity ?? 0));

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const d = await api<{ id: string }>(`/businesses/${businessId}/inventory/production`, { method: 'POST', json: {
        date, warehouseId, itemId, quantity: quantity.replace(',', '.'),
        lines: lines.filter((l) => num(l.used) > 0).map((l) => ({ itemId: l.itemId, quantity: l.used.replace(',', '.') })),
        ...(num(extraCost) > 0 ? { extraCost: extraCost.replace(',', '.'), extraAccountId } : {}),
      } });
      onDone(d);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (!products.length) {
    return (
      <div className="card text-sm text-slate-600">
        Asnjë produkt nuk ka normë prodhimi. Hap artikullin që prodhon (te Artikujt) dhe shto lëndët për 1 njësi.
        <div className="mt-3"><button className="btn-secondary" onClick={onCancel}>Mbyll</button></div>
      </div>
    );
  }

  return (
    <div className="card space-y-4 overflow-x-auto">
      <h2 className="font-semibold">Prodhim</h2>
      <div className="grid gap-4 md:grid-cols-4">
        <div className="md:col-span-2">
          <label className="label" htmlFor="pr-item">Produkti</label>
          <select id="pr-item" className="input" value={itemId} onChange={(e) => setItemId(e.target.value)}>
            {products.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pr-qty">Sasia e prodhuar{product && ` (${product.unit})`}</label>
          <input id="pr-qty" className="input text-right" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
        <div><label className="label" htmlFor="pr-date">Data</label><input id="pr-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        {active.length > 1 && (
          <div>
            <label className="label" htmlFor="pr-wh">Magazina</label>
            <select id="pr-wh" className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              {active.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <table className="table min-w-[640px]">
        <thead><tr><th>Përbërësi</th><th className="w-32 num">Sipas normës</th><th className="w-36 num">E përdorur</th><th className="w-28 num">Në stok</th><th className="w-28 num">Kosto</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.itemId}>
              <td>{l.code} · {l.name}</td>
              <td className="num text-slate-600">{quantity ? `${qty(String(num(quantity) * Number(l.quantity)))} ${l.unit}` : '—'}</td>
              <td><input className={`input text-right ${num(l.used) > Number(l.stock?.totalQuantity ?? 0) ? '!border-red-500' : ''}`} inputMode="decimal" aria-label={`E përdorur ${l.code}`}
                value={l.used} onChange={(e) => setUsed({ ...used, [l.itemId]: e.target.value })} /></td>
              <td className="num text-slate-600">{qty(l.stock?.totalQuantity ?? '0')}</td>
              <td className="num">{eur(num(l.used) * Number(l.stock?.avgCost ?? 0))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4} className="text-right">Lëndët</td><td className="num">{eur(materials)}</td></tr></tfoot>
      </table>
      <div className="grid gap-4 md:grid-cols-4">
        <div>
          <label className="label" htmlFor="pr-extra">Kosto shtesë (puna, energjia)</label>
          <input id="pr-extra" className="input text-right" inputMode="decimal" placeholder="0,00" value={extraCost} onChange={(e) => setExtraCost(e.target.value)} />
        </div>
        {num(extraCost) > 0 && (
          <div className="md:col-span-2">
            <label className="label" htmlFor="pr-acc">Nga llogaria</label>
            <select id="pr-acc" className="input" value={extraAccountId} onChange={(e) => setExtraAccountId(e.target.value)}>
              {costAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <p className="text-sm">
        Kosto e produktit: <span className="font-semibold tabular-nums">{eur(total)} €</span>
        {num(quantity) > 0 && <span className="text-slate-600"> · {eur(total / num(quantity))} € për {product?.unit}</span>}
      </p>
      {short.length > 0 && <p className="text-sm text-red-700">Stoku nuk mjafton për: {short.map((l) => l.name).join(', ')}.</p>}
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy || !(num(quantity) > 0) || short.length > 0} onClick={submit}>{busy ? 'Duke regjistruar…' : 'Regjistro prodhimin'}</button>
        <button className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </div>
  );
}
