'use client';

import { useEffect, useState } from 'react';
import { api, type Account } from '@/lib/api';
import { lifeLabel, type Asset, type AssetDetail, type TaxCategory } from '@/lib/assets';

const firstOfNextMonth = (d: string) => {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

/** Forma e asetit: e re ose ndryshim. Pas amortizimit të parë fushat e amortizimit bllokohen (`locked`). */
export function AssetForm({ businessId, asset, locked, onCancel, onSaved }: {
  businessId: string; asset?: Asset; locked?: boolean; onCancel: () => void; onSaved: (a: AssetDetail) => void;
}) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<TaxCategory[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    name: asset?.name ?? '',
    accountId: asset?.accountId ?? '',
    acquisitionDate: asset?.acquisitionDate ?? new Date().toISOString().slice(0, 10),
    cost: asset?.cost ?? '',
    salvage: asset?.salvage ?? '0',
    years: asset ? String(Math.floor(asset.lifeMonths / 12)) : '5',
    months: asset ? String(asset.lifeMonths % 12) : '0',
    depreciationStart: asset?.depreciationStart.slice(0, 7) ?? '',
    openingAccumulated: asset?.openingAccumulated ?? '0',
    taxCategory: asset?.taxCategory ?? 'computers',
    taxRate: asset?.taxRate ?? '',
    notes: asset?.notes ?? '',
  });
  const [brought, setBrought] = useState(Number(asset?.openingAccumulated ?? 0) > 0);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    api<Account[]>(`/businesses/${businessId}/accounts`).then((all) => {
      const list = all.filter((a) => a.type === 'asset' && a.isPostable && a.isActive && a.code !== '1690')
        .sort((a, b) => Number(!b.code.startsWith('16')) - Number(!a.code.startsWith('16')) || a.code.localeCompare(b.code));
      setAccounts(list);
      if (!asset) setF((x) => ({ ...x, accountId: x.accountId || list.find((a) => a.code === '1600')?.id || list[0]?.id || '' }));
    }, (e) => setError(e.message));
    api<TaxCategory[]>(`/businesses/${businessId}/assets/tax-categories`).then(setCategories, () => undefined);
  }, [businessId, asset]);

  const lifeMonths = Number(f.years || 0) * 12 + Number(f.months || 0);
  const category = categories.find((c) => c.key === f.taxCategory);
  const start = f.depreciationStart ? `${f.depreciationStart}-01` : f.acquisitionDate ? firstOfNextMonth(f.acquisitionDate) : '';
  const base = Number(f.cost || 0) - Number(f.salvage || 0) - (brought ? Number(f.openingAccumulated || 0) : 0);
  const monthly = lifeMonths > 0 && base > 0 ? base / lifeMonths : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const body = {
      name: f.name, accountId: f.accountId, acquisitionDate: f.acquisitionDate, cost: f.cost, salvage: f.salvage || '0', lifeMonths,
      depreciationStart: start || undefined, openingAccumulated: brought ? f.openingAccumulated || '0' : '0',
      taxCategory: f.taxCategory, taxRate: f.taxRate || category?.rate, notes: f.notes,
    };
    const payload = locked ? { name: body.name, taxCategory: body.taxCategory, taxRate: body.taxRate, notes: body.notes } : body;
    try {
      const saved = await api<AssetDetail>(asset ? `/businesses/${businessId}/assets/${asset.id}` : `/businesses/${businessId}/assets`,
        { method: asset ? 'PATCH' : 'POST', json: payload });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="font-medium">{asset ? `Ndrysho ${asset.label}` : 'Aset i ri'}</h2>
      {locked && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">Aseti ka amortizim të postuar: kosto, jeta dhe fillimi nuk ndryshojnë. Për t’i ndryshuar, anulo amortizimet e tij.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="a-name">Emri</label>
          <input id="a-name" className="input" required value={f.name} onChange={set('name')} placeholder="p.sh. Laptop Dell Latitude" />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="a-acc">Llogaria</label>
          <select id="a-acc" className="input" required disabled={locked} value={f.accountId} onChange={set('accountId')}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="a-date">Data e blerjes</label>
          <input id="a-date" type="date" className="input" required disabled={locked} value={f.acquisitionDate} onChange={set('acquisitionDate')} />
        </div>
        <div>
          <label className="label" htmlFor="a-cost">Kosto (pa TVSH)</label>
          <input id="a-cost" className="input num" required disabled={locked} inputMode="decimal" value={f.cost} onChange={set('cost')} />
        </div>
        <div>
          <label className="label" htmlFor="a-salv">Vlera e mbetur</label>
          <input id="a-salv" className="input num" disabled={locked} inputMode="decimal" value={f.salvage} onChange={set('salvage')} />
        </div>
        <div>
          <span className="label">Jeta e dobishme</span>
          <div className="flex gap-2">
            <input aria-label="Vjet" className="input num" disabled={locked} inputMode="numeric" value={f.years} onChange={set('years')} />
            <span className="self-center text-sm text-slate-500">vjet</span>
            <input aria-label="Muaj" className="input num" disabled={locked} inputMode="numeric" value={f.months} onChange={set('months')} />
            <span className="self-center text-sm text-slate-500">muaj</span>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="a-start">Fillon amortizimi</label>
          <input id="a-start" type="month" className="input" disabled={locked} value={f.depreciationStart || start.slice(0, 7)} onChange={set('depreciationStart')} />
        </div>
        <div>
          <label className="label" htmlFor="a-cat">Kategoria tatimore</label>
          <select id="a-cat" className="input" value={f.taxCategory} onChange={(e) => setF({ ...f, taxCategory: e.target.value, taxRate: '' })}>
            {categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="a-rate">Norma tatimore % në vit</label>
          <input id="a-rate" className="input num" inputMode="decimal" value={f.taxRate || category?.rate || ''} onChange={set('taxRate')} />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" disabled={locked} checked={brought} onChange={(e) => setBrought(e.target.checked)} />
          Aset i sjellë nga vitet e kaluara
        </label>
      </div>
      {brought && (
        <div className="grid gap-4 rounded-md bg-slate-50 p-4 sm:grid-cols-[16rem_1fr] sm:items-end">
          <div>
            <label className="label" htmlFor="a-open">Amortizimi i akumuluar deri në fillim</label>
            <input id="a-open" className="input num" disabled={locked} inputMode="decimal" value={f.openingAccumulated} onChange={set('openingAccumulated')} />
          </div>
          <p className="text-sm text-slate-600">
            Shëno amortizimin e akumuluar që është në gjendjen fillestare (1690) dhe muajt që i kanë mbetur asetit si jetë. Kosto dhe i akumuluari duhet të jenë tashmë në libër.
          </p>
        </div>
      )}
      <div>
        <label className="label" htmlFor="a-notes">Shënime</label>
        <textarea id="a-notes" className="input" rows={2} value={f.notes} onChange={set('notes')} placeholder="Numri serik, furnitori, vendndodhja…" />
      </div>
      <p className="text-sm text-slate-600">
        {lifeMonths > 0 && monthly > 0
          ? <>Amortizim linear: <strong>{monthly.toLocaleString('sq-AL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</strong> në muaj për {lifeLabel(lifeMonths)}, nga {start.slice(5, 7)}/{start.slice(0, 4)}.</>
          : 'Shëno koston dhe jetën e dobishme.'}
        {' '}Kosto hyn në llogari nga fatura e blerjes ose importi; regjistri nuk e poston blerjen sërish.
      </p>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy}>{busy ? 'Duke ruajtur…' : 'Ruaj'}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </form>
  );
}
