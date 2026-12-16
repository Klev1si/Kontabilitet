'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, eur, ITEM_KIND, qty, type Account, type Item, type ItemKind } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ReportTabs, STOCK_TABS } from '@/components/report-tabs';

type Form = {
  code: string; name: string; kind: ItemKind; unit: string; barcode: string; salePrice: string; vatRate: string; minQuantity: string;
  inventoryAccountId: string; cogsAccountId: string; revenueAccountId: string; expenseAccountId: string;
};
const empty: Form = {
  code: '', name: '', kind: 'goods', unit: 'copë', barcode: '', salePrice: '', vatRate: '18', minQuantity: '',
  inventoryAccountId: '', cogsAccountId: '', revenueAccountId: '', expenseAccountId: '',
};

export default function ItemsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [list, setList] = useState<Item[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [form, setForm] = useState<Form>(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Item[]>(`/businesses/${businessId}/items`).then(setList), [businessId]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
    api<Account[]>(`/businesses/${businessId}/accounts`).then(setAccounts, (e) => setError(e.message));
  }, [load, businessId]);

  const byType = useMemo(() => {
    const ok = accounts.filter((a) => a.isPostable && a.isActive);
    return (type: string) => ok.filter((a) => a.type === type);
  }, [accounts]);

  const filtered = list.filter((i) => {
    const s = search.trim().toLowerCase();
    return !s || i.code.toLowerCase().includes(s) || i.name.toLowerCase().includes(s) || (i.barcode ?? '').includes(s);
  });

  function edit(i: Item) {
    setEditing(i.id);
    setShowForm(true);
    setForm({
      code: i.code, name: i.name, kind: i.kind, unit: i.unit, barcode: i.barcode ?? '', salePrice: i.salePrice ? String(Number(i.salePrice)) : '',
      vatRate: String(Number(i.vatRate)), minQuantity: i.minQuantity ? String(Number(i.minQuantity)) : '',
      inventoryAccountId: i.inventoryAccountId ?? '', cogsAccountId: i.cogsAccountId ?? '', revenueAccountId: i.revenueAccountId ?? '', expenseAccountId: i.expenseAccountId ?? '',
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const goods = form.kind === 'goods';
      const body = {
        code: form.code, name: form.name, kind: form.kind, unit: form.unit || 'copë', barcode: form.barcode, salePrice: form.salePrice,
        vatRate: form.vatRate, minQuantity: goods ? form.minQuantity : '',
        inventoryAccountId: goods ? form.inventoryAccountId || undefined : undefined,
        cogsAccountId: goods ? form.cogsAccountId || undefined : undefined,
        revenueAccountId: form.revenueAccountId || undefined,
        expenseAccountId: goods ? undefined : form.expenseAccountId || undefined,
      };
      if (editing) await api(`/businesses/${businessId}/items/${editing}`, { method: 'PATCH', json: body });
      else await api(`/businesses/${businessId}/items`, { method: 'POST', json: body });
      setForm(empty);
      setEditing(null);
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(i: Item) {
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/items/${i.id}`, { method: 'PATCH', json: { isActive: !i.isActive } });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const accountSelect = (id: string, label: string, k: keyof Form, type: string, hint: string) => (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <select className="input" id={id} value={form[k]} onChange={set(k)}>
        <option value="">{hint}</option>
        {byType(type).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
      </select>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Artikujt</h1>
        {canManage && (
          <button className="btn" onClick={() => { setShowForm((s) => !s); setEditing(null); setForm(empty); }}>
            {showForm ? 'Mbyll' : 'Artikull i ri'}
          </button>
        )}
      </div>
      <ReportTabs tabs={STOCK_TABS} />
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {showForm && (
        <form className="card grid gap-4 sm:grid-cols-4" onSubmit={save}>
          <h2 className="font-semibold sm:col-span-4">{editing ? 'Ndrysho artikullin' : 'Artikull i ri'}</h2>
          <div>
            <label className="label" htmlFor="i-code">Kodi</label>
            <input className="input" id="i-code" required value={form.code} onChange={set('code')} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="i-name">Emri</label>
            <input className="input" id="i-name" required value={form.name} onChange={set('name')} />
          </div>
          <div>
            <label className="label" htmlFor="i-kind">Lloji</label>
            <select className="input" id="i-kind" value={form.kind} onChange={set('kind')}>
              {Object.entries(ITEM_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="i-unit">Njësia</label>
            <input className="input" id="i-unit" value={form.unit} onChange={set('unit')} />
          </div>
          <div>
            <label className="label" htmlFor="i-price">Çmimi i shitjes pa TVSH</label>
            <input className="input num" id="i-price" inputMode="decimal" value={form.salePrice} onChange={set('salePrice')} />
          </div>
          <div>
            <label className="label" htmlFor="i-vat">TVSH</label>
            <select className="input" id="i-vat" value={form.vatRate} onChange={set('vatRate')}>
              <option value="18">18%</option><option value="8">8%</option><option value="0">0%</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="i-barcode">Barkodi</label>
            <input className="input" id="i-barcode" value={form.barcode} onChange={set('barcode')} />
          </div>
          {form.kind === 'goods' && (
            <div>
              <label className="label" htmlFor="i-min">Sasia minimale</label>
              <input className="input num" id="i-min" inputMode="decimal" value={form.minQuantity} onChange={set('minQuantity')} />
            </div>
          )}
          {form.kind === 'goods' && accountSelect('i-inv', 'Llogaria e stokut', 'inventoryAccountId', 'asset', 'Parazgjedhje: 1300')}
          {form.kind === 'goods' && accountSelect('i-cogs', 'Kosto e mallit të shitur', 'cogsAccountId', 'expense', 'Parazgjedhje: 5100')}
          {accountSelect('i-rev', 'Llogaria e të hyrave', 'revenueAccountId', 'revenue', form.kind === 'goods' ? 'Parazgjedhje: 4100' : 'Parazgjedhje: 4200')}
          {form.kind === 'service' && accountSelect('i-exp', 'Llogaria e shpenzimit (blerje)', 'expenseAccountId', 'expense', 'Parazgjedhje: 5900')}
          <div className="sm:col-span-4">
            <button className="btn" disabled={busy}>{editing ? 'Ruaj ndryshimet' : 'Ruaj artikullin'}</button>
          </div>
        </form>
      )}

      <input className="input max-w-sm" placeholder="Kërko sipas kodit, emrit ose barkodit" value={search} onChange={(e) => setSearch(e.target.value)} />

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-28">Kodi</th><th>Emri</th><th className="w-24">Lloji</th><th className="num w-28">Çmimi</th>
              <th className="num w-16">TVSH</th><th className="num w-32">Gjendja</th><th className="num w-28">Vlera</th><th className="w-36" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((i) => (
              <tr key={i.id} className={i.isActive ? '' : 'text-slate-400'}>
                <td className="tabular-nums">{i.code}</td>
                <td>
                  {i.kind === 'goods'
                    ? <Link href={`/b/${businessId}/stock/items/${i.id}`} className="text-blue-700 hover:underline">{i.name}</Link>
                    : i.name}
                  {i.barcode && <span className="block text-xs text-slate-500">{i.barcode}</span>}
                </td>
                <td>{ITEM_KIND[i.kind]}</td>
                <td className="num">{i.salePrice ? eur(i.salePrice) : '—'}</td>
                <td className="num">{Number(i.vatRate)}%</td>
                <td className={`num ${i.minQuantity && Number(i.quantity) < Number(i.minQuantity) ? 'text-amber-700' : ''}`}>
                  {i.kind === 'goods' ? `${qty(i.quantity ?? 0)} ${i.unit}` : '—'}
                </td>
                <td className="num">{i.kind === 'goods' ? eur(i.value ?? 0) : '—'}</td>
                <td className="text-right">
                  {canManage && (
                    <span className="space-x-3 text-sm">
                      <button className="text-blue-700 hover:underline" onClick={() => edit(i)}>Ndrysho</button>
                      <button className="text-blue-700 hover:underline" onClick={() => toggleActive(i)}>{i.isActive ? 'Çaktivizo' : 'Aktivizo'}</button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka ende artikuj. Shto mallrat dhe shërbimet që blen ose shet, për t’i zgjedhur te faturat.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
