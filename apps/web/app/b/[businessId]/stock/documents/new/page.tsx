'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, eur, qty, STOCK_DOCUMENT_KIND, type Account, type Item, type StockDocument, type StockDocumentKind, type Warehouse } from '@/lib/api';

type Line = { itemId: string; quantity: string; unitCost: string };
const today = () => new Date().toISOString().slice(0, 10);
const HELP: Record<StockDocumentKind, string> = {
  opening:
    'Malli që ke në magazinë kur fillon të punosh me programin. Shkruaj sasinë dhe koston për njësi pa TVSH. Postohet Db 1300 Stoqet / Kr 3100 Kapitali (ose llogaria që zgjedh).',
  adjustment:
    'Pas numërimit fizik: shkruaj tepricën me plus dhe mungesën me minus (p.sh. −2). Mungesa del me koston mesatare: Db 5900 Shpenzime të tjera / Kr 1300. Teprica hyn me koston që shkruan ose me mesataren.',
  transfer: 'Malli kalon nga një magazinë në tjetrën me koston mesatare. Nuk ka regjistrim kontabël, sepse vlera e stokut nuk ndryshon.',
};

export default function NewStockDocumentPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const [kind, setKind] = useState<StockDocumentKind>('opening');
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [counterAccountId, setCounterAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ itemId: '', quantity: '', unitCost: '' }]);
  const [items, setItems] = useState<Item[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      api<Item[]>(`/businesses/${businessId}/items`),
      api<Warehouse[]>(`/businesses/${businessId}/warehouses`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
    ]).then(([i, w, a]) => {
      setItems(i.filter((x) => x.kind === 'goods' && x.isActive));
      const active = w.filter((x) => x.isActive);
      setWarehouses(active);
      setWarehouseId(active[0]?.id ?? '');
      setToWarehouseId(active[1]?.id ?? '');
      setAccounts(a.filter((x) => x.isPostable && x.isActive));
    }, (e) => setError(e.message));
  }, [businessId]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const needsCost = (l: Line) => kind === 'opening' || (kind === 'adjustment' && Number(l.quantity) > 0);
  const total = lines.reduce((s, l) => s + (needsCost(l) ? Number(l.quantity || 0) * Number(l.unitCost || 0) : 0), 0);
  const ready = warehouseId && lines.length > 0 && lines.every((l) => l.itemId && Number(l.quantity) && (kind !== 'opening' || l.unitCost))
    && (kind !== 'transfer' || (toWarehouseId && toWarehouseId !== warehouseId));

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const doc = await api<StockDocument>(`/businesses/${businessId}/stock/documents`, {
        method: 'POST',
        json: {
          kind, date, warehouseId, notes,
          toWarehouseId: kind === 'transfer' ? toWarehouseId : undefined,
          counterAccountId: kind !== 'transfer' && counterAccountId ? counterAccountId : undefined,
          lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitCost: needsCost(l) && l.unitCost ? l.unitCost : undefined })),
        },
      });
      router.push(`/b/${businessId}/stock/documents/${doc.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Link href={`/b/${businessId}/stock/documents`} className="text-sm text-blue-700 hover:underline">← Dokumentet e stokut</Link>
      <h1 className="text-2xl font-semibold">Dokument i ri stoku</h1>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {items.length === 0 && (
        <p className="rounded-md bg-blue-50 p-3 text-sm text-blue-800">
          Nuk ka artikuj mall aktivë. Shtoji te <Link href={`/b/${businessId}/stock/items`} className="underline">Artikujt</Link>.
        </p>
      )}

      <div className="card grid gap-4 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor="kind">Lloji</label>
          <select className="input" id="kind" value={kind} onChange={(e) => setKind(e.target.value as StockDocumentKind)}>
            {Object.entries(STOCK_DOCUMENT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="date">Data</label>
          <input className="input" id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="wh">{kind === 'transfer' ? 'Nga magazina' : 'Magazina'}</label>
          <select className="input" id="wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        {kind === 'transfer' ? (
          <div>
            <label className="label" htmlFor="towh">Te magazina</label>
            <select className="input" id="towh" value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}>
              <option value="">Zgjidh…</option>
              {warehouses.filter((w) => w.id !== warehouseId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {warehouses.length < 2 && (
              <Link href={`/b/${businessId}/stock/warehouses`} className="mt-1 inline-block text-xs text-blue-700 hover:underline">+ Shto magazinë</Link>
            )}
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="counter">Llogaria kundërpartie</label>
            <select className="input" id="counter" value={counterAccountId} onChange={(e) => setCounterAccountId(e.target.value)}>
              <option value="">Parazgjedhje: {kind === 'opening' ? '3100' : '5900'}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          </div>
        )}
        <div className="sm:col-span-4">
          <label className="label" htmlFor="notes">Shënime</label>
          <input className="input" id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <p className="text-sm text-slate-600 sm:col-span-4">{HELP[kind]}</p>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[700px]">
          <thead>
            <tr>
              <th>Artikulli</th><th className="num w-32">Sasia</th>
              {kind !== 'transfer' && <th className="num w-36">Kostoja/njësi pa TVSH</th>}
              {kind !== 'transfer' && <th className="num w-28">Vlera</th>}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const it = itemById.get(l.itemId);
              return (
                <tr key={i} className="align-top">
                  <td>
                    <select className="input" value={l.itemId} aria-label={`Artikulli rreshti ${i + 1}`} onChange={(e) => setLine(i, { itemId: e.target.value })}>
                      <option value="">Zgjidh…</option>
                      {items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name} ({qty(x.quantity ?? 0)} {x.unit})</option>)}
                    </select>
                  </td>
                  <td>
                    <input className="input num" inputMode="decimal" value={l.quantity} aria-label={`Sasia rreshti ${i + 1}`}
                      placeholder={kind === 'adjustment' ? '+3 ose −2' : ''} onChange={(e) => setLine(i, { quantity: e.target.value.replace('−', '-') })} />
                    {it && <span className="text-xs text-slate-500">{it.unit}</span>}
                  </td>
                  {kind !== 'transfer' && (
                    <td>
                      {needsCost(l) ? (
                        <input className="input num" inputMode="decimal" value={l.unitCost} aria-label={`Kostoja rreshti ${i + 1}`}
                          placeholder={kind === 'adjustment' ? 'mesatarja' : ''} onChange={(e) => setLine(i, { unitCost: e.target.value })} />
                      ) : <span className="block pt-2 text-right text-xs text-slate-500">kostoja mesatare</span>}
                    </td>
                  )}
                  {kind !== 'transfer' && (
                    <td className="num pt-4">{needsCost(l) && l.unitCost ? eur(Number(l.quantity || 0) * Number(l.unitCost)) : ''}</td>
                  )}
                  <td className="pt-4">
                    {lines.length > 1 && (
                      <button className="text-slate-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Hiq rreshtin">✕</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex items-center justify-between p-4">
          <button className="btn-secondary" onClick={() => setLines((ls) => [...ls, { itemId: '', quantity: '', unitCost: '' }])}>+ Rresht</button>
          {kind !== 'transfer' && total > 0 && <span className="text-sm">Vlera e hyrjeve: <strong>{eur(total)} €</strong></span>}
        </div>
      </div>

      <button className="btn" disabled={busy || !ready} onClick={save}>Regjistro dokumentin</button>
    </div>
  );
}
