'use client';

import { useEffect, useMemo, useState } from 'react';
import { ProjectSelect, useProjects } from '@/components/project-select';
import { api, eur, qty, type Account } from '@/lib/api';
import { KIND_LABEL, MANUAL_KINDS, type Item, type StockDoc, type Warehouse } from '@/lib/inventory';

type Kind = (typeof MANUAL_KINDS)[number];
type Line = { key: number; itemId: string; quantity: string; unitCost: string };

const today = () => new Date().toISOString().slice(0, 10);
const CONTROL = ['1200', '1400', '2100', '2150', '2200'];
const HINT: Record<Kind, string> = {
  receipt: 'Mall që hyn pa faturë furnitori (p.sh. prodhim, dhurim, kapital në natyrë). Blerjet nga furnitorët regjistrohen me faturë blerjeje.',
  issue: 'Mall që del pa shitje (përdorim i brendshëm, dëmtim, mostër). Vlera llogaritet me koston mesatare.',
  transfer: 'Lëvizje mes magazinave me koston mesatare; nuk ndryshon vlerën gjithsej.',
  count: 'Shëno sasinë e numëruar; diferencat regjistrohen si mungesë (5900) ose tepricë (4900).',
};
let nextKey = 1;
const emptyLine = (): Line => ({ key: nextKey++, itemId: '', quantity: '', unitCost: '' });

export function NewDocument({ businessId, warehouses, items, accounts, onCancel, onDone }: {
  businessId: string; warehouses: Warehouse[]; items: Item[]; accounts: Account[]; onCancel: () => void; onDone: (d: StockDoc) => void;
}) {
  const active = warehouses.filter((w) => w.active);
  const [kind, setKind] = useState<Kind>('receipt');
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState(active.find((w) => w.isDefault)?.id ?? active[0]?.id ?? '');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [description, setDescription] = useState('');
  const [counterpartAccountId, setCounterpart] = useState('');
  const [projectId, setProjectId] = useState('');
  const projects = useProjects(businessId);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [book, setBook] = useState<Map<string, Item>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const counterparts = useMemo(() => accounts.filter((a) => a.isPostable && a.isActive && !a.code.startsWith('13') && !CONTROL.includes(a.code)), [accounts]);
  const itemsActive = items.filter((i) => i.active);
  useEffect(() => {
    const pref = kind === 'issue' ? '5900' : kind === 'receipt' ? '4900' : '';
    setCounterpart(counterparts.find((a) => a.code === pref)?.id ?? '');
  }, [kind, counterparts]);

  // Sasitë dhe kostot në magazinën e zgjedhur (për inventarizimin dhe daljet).
  useEffect(() => {
    if (!warehouseId) return;
    api<Item[]>(`/businesses/${businessId}/inventory/items?warehouseId=${warehouseId}`).then((r) => setBook(new Map(r.map((i) => [i.id, i]))), () => {});
  }, [businessId, warehouseId]);

  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const filled = lines.filter((l) => l.itemId);
  const needsCounterpart = kind === 'receipt' || kind === 'issue';
  const valid = date && warehouseId && description.trim().length >= 2 && filled.length > 0
    && (!needsCounterpart || counterpartAccountId) && (kind !== 'transfer' || (toWarehouseId && toWarehouseId !== warehouseId))
    && filled.every((l) => l.quantity.trim() !== '' && (kind === 'count' || Number(l.quantity) > 0) && (kind !== 'receipt' || l.unitCost.trim() !== ''));

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const body = {
        kind, date, warehouseId, description,
        ...(kind === 'transfer' ? { toWarehouseId } : {}),
        ...(needsCounterpart ? { counterpartAccountId, projectId: projectId || null } : {}),
        lines: filled.map((l) => kind === 'receipt' ? { itemId: l.itemId, quantity: l.quantity, unitCost: l.unitCost }
          : kind === 'count' ? { itemId: l.itemId, counted: l.quantity, ...(l.unitCost ? { unitCost: l.unitCost } : {}) }
          : { itemId: l.itemId, quantity: l.quantity }),
      };
      onDone(await api<StockDoc>(`/businesses/${businessId}/inventory/documents`, { method: 'POST', json: body }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  /** Inventarizim: mbush të gjithë artikujt me gjendje në magazinë, që të shënohet vetëm sasia e numëruar. */
  function loadAll() {
    const rows = itemsActive.filter((i) => Number(book.get(i.id)?.quantity ?? 0) !== 0);
    setLines(rows.length ? rows.map((i) => ({ key: nextKey++, itemId: i.id, quantity: String(Number(book.get(i.id)!.quantity)), unitCost: '' })) : [emptyLine()]);
  }

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap gap-2">
        {MANUAL_KINDS.map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)}
            className={`rounded-md border px-3 py-1.5 text-sm ${kind === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700'}`}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <p className="text-sm text-slate-500">{HINT[kind]}</p>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="grid gap-4 md:grid-cols-4">
        <div>
          <label className="label" htmlFor="doc-date">Data</label>
          <input id="doc-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="doc-wh">{kind === 'transfer' ? 'Nga magazina' : 'Magazina'}</label>
          <select id="doc-wh" className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {active.length === 0 && <option value="">Magazina kryesore krijohet me artikullin e parë</option>}
            {active.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        {kind === 'transfer' && (
          <div>
            <label className="label" htmlFor="doc-to">Në magazinën</label>
            <select id="doc-to" className="input" value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}>
              <option value="">Zgjidh…</option>
              {active.filter((w) => w.id !== warehouseId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {active.length < 2 && <p className="mt-1 text-xs text-slate-500">Shto një magazinë tjetër te “Magazinat”.</p>}
          </div>
        )}
        {needsCounterpart && (
          <div>
            <label className="label" htmlFor="doc-cp">{kind === 'receipt' ? 'Kundrejt llogarisë (kredi)' : 'Kundrejt llogarisë (debi)'}</label>
            <select id="doc-cp" className="input" value={counterpartAccountId} onChange={(e) => setCounterpart(e.target.value)}>
              <option value="">Zgjidh…</option>
              {counterparts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          </div>
        )}
        {needsCounterpart && projects.some((p) => p.status === 'active') && (
          <div>
            <label className="label" htmlFor="doc-project">{kind === 'issue' ? 'Për projektin / kantierin' : 'Projekti'}</label>
            <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} label="Projekti" />
          </div>
        )}
        <div className="md:col-span-4">
          <label className="label" htmlFor="doc-desc">Përshkrimi</label>
          <input id="doc-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Artikulli</th><th className="w-32 num">Gjendja</th>
            <th className="w-32 num">{kind === 'count' ? 'Sasia e numëruar' : 'Sasia'}</th>
            {(kind === 'receipt' || kind === 'count') && <th className="w-32 num">{kind === 'count' ? 'Kosto (për tepricë)' : 'Kosto për njësi'}</th>}
            <th className="w-28 num">{kind === 'count' ? 'Diferenca' : kind === 'receipt' ? 'Vlera' : 'Kosto mes.'}</th><th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, idx) => {
            const b = book.get(l.itemId);
            const onHand = Number(b?.quantity ?? 0);
            const diff = Number((l.quantity || '0').replace(',', '.')) - onHand;
            return (
              <tr key={l.key}>
                <td>
                  <select aria-label={`Artikulli ${idx + 1}`} className="input py-1" value={l.itemId} onChange={(e) => set(l.key, { itemId: e.target.value })}>
                    <option value="">Zgjidh…</option>
                    {itemsActive.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
                  </select>
                </td>
                <td className="num text-slate-500">{l.itemId ? `${qty(onHand)} ${b?.unit ?? ''}` : ''}</td>
                <td><input aria-label={`Sasia ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.quantity}
                  onChange={(e) => set(l.key, { quantity: e.target.value.replace(',', '.') })} /></td>
                {(kind === 'receipt' || kind === 'count') && (
                  <td><input aria-label={`Kosto ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.unitCost}
                    placeholder={b?.avgCost ? eur(b.avgCost) : ''} disabled={kind === 'count' && !(diff > 0)}
                    onChange={(e) => set(l.key, { unitCost: e.target.value.replace(',', '.') })} /></td>
                )}
                <td className="num">
                  {kind === 'count' ? (l.itemId && l.quantity !== '' ? <span className={diff < 0 ? 'text-red-700' : diff > 0 ? 'text-green-700' : 'text-slate-400'}>{diff > 0 ? '+' : ''}{qty(diff)}</span> : '')
                    : kind === 'receipt' ? (l.quantity && l.unitCost ? eur(Number(l.quantity) * Number(l.unitCost)) : '')
                    : b?.avgCost ? eur(b.avgCost) : ''}
                </td>
                <td>{lines.length > 1 && <button aria-label="Hiq rreshtin" className="text-slate-400 hover:text-red-700" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Rresht</button>
        {kind === 'count' && <button type="button" className="btn-secondary" onClick={loadAll}>Mbush me gjendjen e magazinës</button>}
      </div>
      {kind === 'count' && <p className="text-xs text-slate-500">Teprica pa kosto të shënuar vlerësohet me koston mesatare aktuale. Artikujt që mungojnë në listë nuk preken.</p>}
      <div className="flex gap-3">
        <button className="btn" disabled={busy || !valid} onClick={save}>{busy ? 'Duke regjistruar…' : 'Regjistro'}</button>
        <button className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </div>
  );
}
