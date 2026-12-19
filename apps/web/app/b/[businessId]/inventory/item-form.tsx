'use client';

import { useState } from 'react';
import { api, type Account } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import type { Item } from '@/lib/inventory';

export function ItemForm({ businessId, accounts, item, onCancel, onSaved }: {
  businessId: string; accounts: Account[]; item?: Item; onCancel: () => void; onSaved: (i: Item) => void;
}) {
  const business = useBusiness();
  const vatRegistered = business?.vatRegistered ?? true;
  const stockAccounts = accounts.filter((a) => a.isPostable && a.isActive && a.code.startsWith('13'));
  const revenueAccounts = accounts.filter((a) => a.isPostable && a.isActive && a.type === 'revenue');
  const [f, setF] = useState({
    code: item?.code ?? '', barcode: item?.barcode ?? '', name: item?.name ?? '', unit: item?.unit ?? 'copë',
    vatRate: item ? String(Number(item.vatRate)) : vatRegistered ? '18' : '0', minQuantity: item?.minQuantity ?? '', salePrice: item ? String(Number(item.salePrice)) : '',
    stockAccountId: item?.stockAccountId ?? stockAccounts.find((a) => a.code === '1300')?.id ?? '',
    revenueAccountId: item?.revenueAccountId ?? revenueAccounts.find((a) => a.code === '4100')?.id ?? '',
    active: item?.active ?? true,
    kind: item?.kind ?? 'stock' as 'stock' | 'recipe',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const hasStock = item && Number(item.totalQuantity) !== 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body = { ...f, minQuantity: f.kind === 'recipe' ? null : f.minQuantity || null, salePrice: f.salePrice || '0', barcode: f.barcode || null, stockAccountId: f.stockAccountId || undefined, revenueAccountId: f.revenueAccountId || undefined };
      const saved = item
        ? await api<Item>(`/businesses/${businessId}/inventory/items/${item.id}`, { method: 'PATCH', json: body })
        : await api<Item>(`/businesses/${businessId}/inventory/items`, { method: 'POST', json: body });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    if (!item || !confirm(`Fshi artikullin "${item.name}"? Lejohet vetëm nëse nuk është përdorur askund.`)) return;
    try {
      await api(`/businesses/${businessId}/inventory/items/${item.id}`, { method: 'DELETE' });
      onSaved(item);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form onSubmit={save} className="card grid gap-4 md:grid-cols-6">
      <h2 className="font-semibold md:col-span-6">{item ? `Ndrysho · ${item.name}` : 'Artikull i ri'}</h2>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 md:col-span-6">{error}</p>}
      <div>
        <label className="label" htmlFor="it-code">Kodi</label>
        <input id="it-code" className="input" value={f.code} onChange={(e) => set({ code: e.target.value })} required />
      </div>
      <div className="md:col-span-3">
        <label className="label" htmlFor="it-name">Emri</label>
        <input id="it-name" className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} required />
      </div>
      <div>
        <label className="label" htmlFor="it-unit">Njësia</label>
        <input id="it-unit" className="input" value={f.unit} onChange={(e) => set({ unit: e.target.value })} list="units" />
        <datalist id="units">{['copë', 'kg', 'l', 'm', 'm²', 'pako', 'kuti'].map((u) => <option key={u} value={u} />)}</datalist>
      </div>
      <div className="md:col-span-2">
        <label className="label" htmlFor="it-kind">Lloji</label>
        <select id="it-kind" className="input" value={f.kind} disabled={!!item && Number(item.totalQuantity) !== 0}
          onChange={(e) => set({ kind: e.target.value as 'stock' | 'recipe' })}>
          <option value="stock">Artikull me stok (mall, lëndë, produkt)</option>
          <option value="recipe">Recetë: pjatë/pije pa stok, dalin përbërësit</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor="it-barcode">Barkodi</label>
        <input id="it-barcode" className="input" value={f.barcode} onChange={(e) => set({ barcode: e.target.value })} />
      </div>
      {f.kind !== 'recipe' && <div>
        <label className="label" htmlFor="it-min">Sasia minimale</label>
        <input id="it-min" className="input" inputMode="decimal" value={f.minQuantity} onChange={e => set({ minQuantity: e.target.value.replace(',', '.') })} />
      </div>}
      <div>
        <label className="label" htmlFor="it-price">Çmimi i shitjes me TVSH</label>
        <input id="it-price" className="input text-right" inputMode="decimal" value={f.salePrice} placeholder="0,00" onChange={(e) => set({ salePrice: e.target.value.replace(',', '.') })} />
      </div>
      <div>
        <label className="label" htmlFor="it-vat">TVSH</label>
        <select id="it-vat" className="input" value={f.vatRate} disabled={!vatRegistered} onChange={(e) => set({ vatRate: e.target.value })}>
          <option value="18">18%</option><option value="8">8%</option><option value="0">0%</option>
        </select>
      </div>
      <div className="md:col-span-2">
        <label className="label" htmlFor="it-stock">Llogaria e stokut</label>
        <select id="it-stock" className="input" value={f.stockAccountId} disabled={!!hasStock} title={hasStock ? 'Nuk ndryshohet pasi artikulli ka lëvizje' : undefined}
          onChange={(e) => set({ stockAccountId: e.target.value })}>
          {stockAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
        </select>
      </div>
      <div className="md:col-span-2">
        <label className="label" htmlFor="it-rev">Llogaria e të hyrave</label>
        <select id="it-rev" className="input" value={f.revenueAccountId} onChange={(e) => set({ revenueAccountId: e.target.value })}>
          {revenueAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
        </select>
      </div>
      {item && (
        <label className="flex items-center gap-2 text-sm md:col-span-6">
          <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Aktiv (joaktivët nuk dalin në fatura dhe kupon)
        </label>
      )}
      <div className="flex gap-3 md:col-span-6">
        <button className="btn" disabled={busy}>Ruaj</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Anulo</button>
        {item && <button type="button" className="btn-secondary ml-auto text-red-700!" onClick={remove}>Fshi</button>}
      </div>
    </form>
  );
}
