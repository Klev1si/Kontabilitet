'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur, qty, type Account } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { useQueryParams } from '../reports/shell';
import { KIND_LABEL, type Item, type StockDocSummary, type StockKind, type Valuation, type Warehouse } from '@/lib/inventory';
import { ItemForm } from './item-form';
import { ItemImport } from './item-import';
import { NewDocument } from './new-document';
import { ProductionForm } from './production-form';
import { Warehouses } from './warehouses';

const today = () => new Date().toISOString().slice(0, 10);
const TABS = [['items', 'Artikujt'], ['documents', 'Dokumentet'], ['stock', 'Gjendja'], ['warehouses', 'Magazinat']] as const;

function Inventory() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [q, setQ] = useQueryParams({ tab: 'items', wh: '', kind: '', date: '' });
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [items, setItems] = useState<Item[]>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const [newDoc, setNewDoc] = useState(false);
  const [production, setProduction] = useState(false);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    const [w, i, a] = await Promise.all([
      api<Warehouse[]>(`/businesses/${businessId}/inventory/warehouses`),
      api<Item[]>(`/businesses/${businessId}/inventory/items${q.wh ? `?warehouseId=${q.wh}` : ''}`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
    ]);
    setWarehouses(w);
    setItems(i);
    setAccounts(a);
  }, [businessId, q.wh]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const s = search.trim().toLowerCase();
  const shown = items?.filter((i) => !s || i.code.toLowerCase().includes(s) || i.name.toLowerCase().includes(s) || i.barcode?.includes(s));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Inventari</h1>
          <p className="text-sm text-slate-500">Kosto mesatare ose FIFO sipas artikullit. shitjet me faturë ose kupon fiskal nxjerrin mallin dhe regjistrojnë koston (5100).</p>
        </div>
        <Link className="btn-secondary" href={'/b/'+businessId+'/inventory/tools'}>Inventari i avancuar</Link>
        {canManage && q.tab === 'items' && !editing && (
          <div className="flex gap-2">
            <a className="btn-secondary" href={`/api/businesses/${businessId}/inventory/items/export.xlsx`}>Shkarko listën (Excel)</a>
            {!importing && <button className="btn-secondary" onClick={() => setImporting(true)}>Importo nga Excel</button>}
            <button className="btn" onClick={() => setEditing('new')}>+ Artikull</button>
          </div>
        )}
        {canManage && q.tab === 'documents' && !newDoc && (
          <div className="flex gap-2">
            {items?.some((i) => i.kind === 'stock' && i.components > 0) && <button className="btn-secondary" onClick={() => setProduction(true)}>+ Prodhim</button>}
            <button className="btn" disabled={!items?.length} title={items?.length ? undefined : 'Shto së pari artikujt'} onClick={() => setNewDoc(true)}>+ Dokument</button>
          </div>
        )}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      <div className="flex gap-3 border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setQ({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${q.tab === k ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>

      {q.tab === 'items' && (
        <>
          {importing && (
            <ItemImport businessId={businessId} onCancel={() => setImporting(false)}
              onDone={(msg) => { setImporting(false); setNotice(msg); load(); }} />
          )}
          {editing && (
            <ItemForm businessId={businessId} accounts={accounts} item={editing === 'new' ? undefined : editing}
              onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
          )}
          <div className="flex flex-wrap items-end gap-3">
            <input className="input max-w-xs" placeholder="Kërko kod, emër ose barkod" value={search} onChange={(e) => setSearch(e.target.value)} />
            {warehouses.length > 1 && (
              <select className="input max-w-xs" aria-label="Magazina" value={q.wh} onChange={(e) => setQ({ wh: e.target.value })}>
                <option value="">Të gjitha magazinat</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            )}
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="table min-w-[900px]">
              <thead>
                <tr>
                  <th className="w-28">Kodi</th><th>Emri</th><th className="w-16">Njësia</th>
                  <th className="w-28 num">{q.wh ? 'Sasia në magazinë' : 'Sasia'}</th><th className="w-28 num">Kosto mes.</th><th className="w-28 num">Vlera</th>
                  <th className="w-28 num">Çmimi shitjes</th><th className="w-16">TVSH</th><th className="w-20">Llog.</th><th className="w-16" />
                </tr>
              </thead>
              <tbody>
                {shown?.map((i) => (
                  <tr key={i.id} className={i.active ? '' : 'text-slate-400'}>
                    <td className="tabular-nums">{i.code}</td>
                    <td>
                      <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/inventory/items/${i.id}`}>{i.name}</Link>
                      {!i.active && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Joaktiv</span>}
                      {i.kind === 'recipe' && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-900">Recetë · {i.components} përbërës</span>}
                      {i.kind === 'stock' && i.components > 0 && <span className="ml-1 rounded bg-blue-50 px-1.5 text-xs text-blue-800">Me normë prodhimi</span>}
                      {i.barcode && <div className="text-xs text-slate-500">{i.barcode}</div>}
                    </td>
                    <td>{i.unit}</td>
                    <td className={`num ${Number(i.quantity) === 0 ? 'text-slate-400' : ''}`}>{qty(i.quantity)}
                      {i.kind === 'stock' && i.minQuantity != null && Number(i.totalQuantity) < Number(i.minQuantity) &&
                        <span className="block text-xs font-medium text-amber-800">Nën minimumin ({qty(i.minQuantity)})</span>}
                    </td>
                    <td className="num">{i.avgCost ? eur(i.avgCost) : '—'}</td>
                    <td className="num">{q.wh ? '' : eur(i.totalValue)}</td>
                    <td className="num">{eur(i.salePrice)}</td>
                    <td>{i.vatRate}%</td>
                    <td className="text-xs text-slate-500">{i.stockAccountCode} / {i.revenueAccountCode}</td>
                    <td>{canManage && <button className="text-sm text-blue-700 hover:underline" onClick={() => setEditing(i)}>Ndrysho</button>}</td>
                  </tr>
                ))}
                {shown?.length === 0 && <tr><td colSpan={10} className="py-6 text-center text-slate-500">{items?.length ? 'Asnjë artikull nuk përputhet me kërkimin.' : 'Nuk ka ende artikuj.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {q.tab === 'documents' && (
        <>
          {production && items && (
            <ProductionForm businessId={businessId} warehouses={warehouses} items={items} accounts={accounts}
              onCancel={() => setProduction(false)} onDone={(d) => router.push(`/b/${businessId}/inventory/${d.id}`)} />
          )}
          {newDoc && items && (
            <NewDocument businessId={businessId} warehouses={warehouses} items={items} accounts={accounts}
              onCancel={() => setNewDoc(false)} onDone={(d) => router.push(`/b/${businessId}/inventory/${d.id}`)} />
          )}
          <Documents businessId={businessId} kind={q.kind} setKind={(kind) => setQ({ kind })} />
        </>
      )}

      {q.tab === 'stock' && (
        <Stock businessId={businessId} warehouses={warehouses} date={q.date || today()} wh={q.wh}
          set={(patch) => setQ(patch)} />
      )}

      {q.tab === 'warehouses' && <Warehouses businessId={businessId} warehouses={warehouses} canManage={canManage} onChange={load} />}
    </div>
  );
}

function Documents({ businessId, kind, setKind }: { businessId: string; kind: string; setKind: (k: string) => void }) {
  const [docs, setDocs] = useState<StockDocSummary[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api<StockDocSummary[]>(`/businesses/${businessId}/inventory/documents${kind ? `?kind=${kind}` : ''}`).then(setDocs, (e) => setError(e.message));
  }, [businessId, kind]);

  return (
    <>
      <select className="input max-w-xs" aria-label="Lloji" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="">Të gjitha llojet</option>
        {(Object.keys(KIND_LABEL) as StockKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </select>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[820px]">
          <thead>
            <tr><th className="w-28">Data</th><th className="w-36">Nr.</th><th className="w-48">Lloji</th><th>Përshkrimi</th><th className="w-40">Magazina</th><th className="w-20 num">Artikuj</th><th className="w-28 num">Vlera</th></tr>
          </thead>
          <tbody>
            {docs?.map((d) => (
              <tr key={d.id} className={d.status === 'cancelled' ? 'text-slate-400' : ''}>
                <td className="tabular-nums">{d.date}</td>
                <td>
                  <Link className="whitespace-nowrap text-blue-700 hover:underline" href={`/b/${businessId}/inventory/${d.id}`}>{d.number}</Link>
                  {d.status === 'cancelled' && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Anuluar</span>}
                </td>
                <td>{KIND_LABEL[d.kind]}</td>
                <td>{d.description}</td>
                <td>{d.warehouseName}{d.toWarehouseName && ` → ${d.toWarehouseName}`}</td>
                <td className="num">{d.lines}</td>
                <td className="num">{eur(d.value)}</td>
              </tr>
            ))}
            {docs?.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">Nuk ka dokumente.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Stock({ businessId, warehouses, date, wh, set }: {
  businessId: string; warehouses: Warehouse[]; date: string; wh: string; set: (p: { date?: string; wh?: string }) => void;
}) {
  const business = useBusiness();
  const [v, setV] = useState<Valuation>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api<Valuation>(`/businesses/${businessId}/inventory/valuation?date=${date}${wh ? `&warehouseId=${wh}` : ''}`).then(setV, (e) => setError(e.message));
  }, [businessId, date, wh]);
  const whName = warehouses.find((w) => w.id === wh)?.name;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div>
          <label className="label" htmlFor="stock-date">Më datë</label>
          <input id="stock-date" className="input" type="date" value={date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
        </div>
        {warehouses.length > 1 && (
          <div>
            <label className="label" htmlFor="stock-wh">Magazina</label>
            <select id="stock-wh" className="input" value={wh} onChange={(e) => set({ wh: e.target.value })}>
              <option value="">Të gjitha</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
        <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
      </div>
      <header className="hidden print:block">
        <p className="text-sm">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</p>
        <h2 className="text-xl font-semibold">Gjendja e stokut më {date}{whName && ` · ${whName}`}</h2>
      </header>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {v?.ledgerCheck && (
        <div className={`rounded-md p-3 text-sm print:hidden ${v.ledgerCheck.ok ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
          {v.ledgerCheck.ok
            ? 'Vlera e stokut përputhet me saldot e llogarive 13xx në librin kryesor.'
            : 'Vlera e stokut nuk përputhet me librin kryesor. Shkaqet e zakonshme: gjendja fillestare ose dogana në 1300 pa dokument magazine, ose blerje në 1300 pa artikull.'}
          <ul className="mt-1">
            {v.ledgerCheck.accounts.map((a) => (
              <li key={a.code} className="tabular-nums">
                {a.code} {a.name}: libri {eur(a.ledger)} · stoku {eur(a.stock)}
                {a.ledger !== a.stock && <strong> · diferenca {eur(Number(a.ledger) - Number(a.stock))}</strong>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card overflow-x-auto p-0 print:border-0 print:shadow-none">
        <table className="table min-w-[720px] print:min-w-0">
          <thead>
            <tr><th className="w-28">Kodi</th><th>Artikulli</th><th className="w-16">Njësia</th><th className="w-20">Llog.</th><th className="w-28 num">Sasia</th><th className="w-28 num">Kosto mes.</th><th className="w-32 num">Vlera</th></tr>
          </thead>
          <tbody>
            {v?.rows.map((r) => (
              <tr key={r.id}>
                <td className="tabular-nums">{r.code}</td><td>{r.name}</td><td>{r.unit}</td><td>{r.stockAccountCode}</td>
                <td className="num">{qty(r.quantity)}</td><td className="num">{r.avgCost ? eur(r.avgCost) : '—'}</td><td className="num">{eur(r.value)}</td>
              </tr>
            ))}
            {v && (
              <tr className="border-t-2 border-slate-300 font-semibold">
                <td /><td>Gjithsej ({v.rows.length} artikuj)</td><td /><td /><td /><td /><td className="num">{eur(v.total)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function InventoryPage() {
  return <Suspense><Inventory /></Suspense>;
}
