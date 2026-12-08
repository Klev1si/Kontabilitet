'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, eur } from '@/lib/api';
import type { Item } from '@/lib/inventory';

type PosItem = Pick<Item, 'id' | 'code' | 'barcode' | 'name' | 'unit' | 'vatRate' | 'salePrice'>;
import { TAX_LABEL, type Coupon, type FiscalDevice, type PaymentKind, type TaxCode } from '@/lib/fiscal';
import { enqueue, isConnectionError, newClientId, type OfflineSale } from '@/lib/offline-pos';

type Line = { key: number; itemId?: string; code?: string; unit?: string; name: string; quantity: string; unitPrice: string; tax: TaxCode; discount: string };

/** Numër i shkruar me presje ose pikë → njësi të plota (p.sh. 4 decimale → ×10⁴); null nëse s'është numër i vlefshëm. */
function units(v: string, decimals: number): bigint | null {
  const s = v.trim().replace(',', '.');
  if (!new RegExp(`^\\d{1,12}(\\.\\d{0,${decimals}})?$`).test(s)) return null;
  const [i, f = ''] = s.split('.');
  return BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals));
}
const fromCents = (c: bigint) => (Number(c) / 100).toFixed(2);
/** E njëjta llogaritje si në server: bruto = sasia × çmimi (gjysmë lart në cent), zbritja = bruto × % (gjysmë lart). */
const amounts = (l: Line) => {
  const q = units(l.quantity, 3);
  const p = units(l.unitPrice, 4);
  const pct = l.discount.trim() ? units(l.discount, 2) : 0n;
  if (q === null || p === null || pct === null || pct >= 10_000n) return null;
  const gross = (q * p + 50_000n) / 100_000n;
  const discount = (gross * pct + 5_000n) / 10_000n;
  return { gross, discount, total: gross - discount };
};
const lineCents = (l: Line) => amounts(l)?.total ?? null;

let nextKey = 1;
const emptyLine = (tax: TaxCode): Line => ({ key: nextKey++, name: '', quantity: '1', unitPrice: '', tax, discount: '' });

export function Pos({ businessId, devices, vatRegistered, onIssued, onQueued }: {
  businessId: string; devices: FiscalDevice[]; vatRegistered: boolean; onIssued: (c: Coupon) => void;
  /** Serveri nuk u arrit: shitja u ruajt në shfletues dhe pret kuponin fiskal */
  onQueued: (s: OfflineSale) => void;
}) {
  const defaultTax: TaxCode = vatRegistered ? '18' : 'exempt';
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? '');
  const [lines, setLines] = useState<Line[]>([emptyLine(defaultTax)]);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [items, setItems] = useState<PosItem[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    // Vetëm artikujt aktivë me çmimin e shitjes (pa kosto e gjendje), edhe për arkëtarin
    api<PosItem[]>(`/businesses/${businessId}/fiscal/items`).then(setItems, () => {});
  }, [businessId]);

  /** Kodi ose barkodi i saktë (p.sh. nga lexuesi) ose emri; i njëjti artikull rrit sasinë. */
  function addItem(term: string) {
    const t = term.trim().toLowerCase();
    if (!t) return;
    const it = items.find((i) => i.barcode === term.trim() || i.code.toLowerCase() === t)
      ?? items.find((i) => `${i.code} · ${i.name}`.toLowerCase() === t)
      ?? items.find((i) => i.name.toLowerCase().includes(t));
    if (!it) return setError(`Nuk u gjet artikulli "${term.trim()}"`);
    setError(undefined);
    setSearch('');
    const tax: TaxCode = vatRegistered ? (String(Number(it.vatRate)) as TaxCode) : 'exempt';
    setLines((ls) => {
      const same = ls.find((l) => l.itemId === it.id);
      if (same) return ls.map((l) => (l === same ? { ...l, quantity: String(Number(l.quantity.replace(',', '.') || '0') + 1) } : l));
      const line: Line = { key: nextKey++, itemId: it.id, code: it.code, unit: it.unit, name: it.name, quantity: '1', unitPrice: String(Number(it.salePrice) || ''), tax, discount: '' };
      const rest = ls.filter((l) => l.name.trim() || l.unitPrice.trim());
      return [...rest, line];
    });
  }

  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const filled = lines.filter((l) => l.name.trim() || l.unitPrice.trim());
  const total = filled.reduce((s, l) => s + (lineCents(l) ?? 0n), 0n);
  const invalid = filled.some((l) => !l.name.trim() || !lineCents(l));
  const totalDiscount = filled.reduce((s, l) => s + (amounts(l)?.discount ?? 0n), 0n);

  // Kartela paguan sa shënohet; pjesa tjetër me para. Kusuri = paratë e marra − pjesa me para.
  const cardCents = units(card || '0', 2) ?? 0n;
  const cashDue = total - cardCents;
  const cashGiven = cash.trim() ? units(cash, 2) : cashDue > 0n ? cashDue : 0n;
  const change = cashGiven !== null ? cashGiven - cashDue : null;
  const canIssue = !busy && deviceId && filled.length > 0 && !invalid && total > 0n && cardCents <= total && change !== null && change >= 0n;

  const vatPreview = useMemo(() => {
    const by = new Map<TaxCode, bigint>();
    for (const l of filled) by.set(l.tax, (by.get(l.tax) ?? 0n) + (lineCents(l) ?? 0n));
    return [...by].map(([tax, gross]) => {
      const r = BigInt(tax === '18' ? 18 : tax === '8' ? 8 : 0);
      const vat = r === 0n ? 0n : (gross * r * 2n + 100n + r) / ((100n + r) * 2n);
      return { tax, gross, vat };
    });
  }, [filled]);

  async function issue() {
    setBusy(true);
    setError(undefined);
    const payments: { kind: PaymentKind; amount: string }[] = [];
    if (cashDue > 0n) payments.push({ kind: 'cash', amount: fromCents(cashDue) });
    if (cardCents > 0n) payments.push({ kind: 'card', amount: fromCents(cardCents) });
    const sale = {
      // ID e shitjes: i njëjti ID nuk lëshon dy kuponë, edhe kur përgjigjja humbet dhe shitja ridërgohet nga radha
      clientId: newClientId(),
      deviceId, payments,
      items: filled.map((l) => ({
        itemId: l.itemId ?? null, name: l.name.trim(), ...(l.unit ? { unit: l.unit } : {}), quantity: l.quantity, unitPrice: l.unitPrice, tax: l.tax,
        ...(l.discount.trim() ? { discountPercent: l.discount.trim().replace(',', '.') } : {}),
      })),
    };
    const soldAt = new Date().toISOString();
    const reset = () => {
      setLines([emptyLine(defaultTax)]);
      setCash('');
      setCard('');
    };
    try {
      if (!navigator.onLine) throw new TypeError('offline');
      // Pa përgjigje brenda 15 sekondave: trajtohet si pa lidhje (ID-ja e mbron nga dyfishimi)
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      const c = await api<Coupon>(`/businesses/${businessId}/fiscal/coupons`, { method: 'POST', json: sale, signal: ctrl.signal })
        .finally(() => clearTimeout(timer));
      reset();
      onIssued(c);
    } catch (e) {
      if (isConnectionError(e) || (e as Error).name === 'AbortError') {
        const queuedSale: OfflineSale = {
          ...sale, soldAt, total: fromCents(total), deviceName: devices.find((d) => d.id === deviceId)?.name ?? '',
        };
        enqueue(businessId, queuedSale);
        reset();
        onQueued(queuedSale);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  if (devices.length === 0) {
    return <div className="card text-sm text-slate-600">Nuk ka pajisje fiskale aktive në mjedisin aktual. Regjistro një te “Pajisjet”.</div>;
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="card space-y-3 p-0">
        {items.length > 0 && (
          <div className="px-4 pt-4">
            <input aria-label="Kërko artikull" className="input" list="pos-items" placeholder="Skano barkodin ose shkruaj kodin / emrin e artikullit, pastaj Enter"
              value={search} onChange={(e) => { const v = e.target.value; if (items.some((i) => `${i.code} · ${i.name}` === v)) addItem(v); else setSearch(v); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(search); } }} />
            <datalist id="pos-items">{items.map((i) => <option key={i.id} value={`${i.code} · ${i.name}`}>{eur(i.salePrice)} €</option>)}</datalist>
          </div>
        )}
        <table className="table">
          <thead>
            <tr><th>Artikulli</th><th className="w-24 num">Sasia</th><th className="w-32 num">Çmimi me TVSH</th><th className="w-36">TVSH</th><th className="w-20 num">Zbr. %</th><th className="w-28 num">Vlera</th><th className="w-8" /></tr>
          </thead>
          <tbody>
            {lines.map((l, idx) => {
              const v = lineCents(l);
              return (
                <tr key={l.key}>
                  <td>
                    <input aria-label={`Artikulli ${idx + 1}`} className="input py-1" value={l.name} placeholder="p.sh. Kafe makiato" onChange={(e) => set(l.key, { name: e.target.value })} />
                    {l.code && <div className="text-xs text-slate-500">{l.code} · del nga magazina</div>}
                  </td>
                  <td><input aria-label={`Sasia ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} /></td>
                  <td><input aria-label={`Çmimi ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.unitPrice} placeholder="0,00"
                    onChange={(e) => set(l.key, { unitPrice: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter' && idx === lines.length - 1) setLines((ls) => [...ls, emptyLine(l.tax)]); }} /></td>
                  <td>
                    <select aria-label={`TVSH ${idx + 1}`} className="input py-1" value={l.tax} onChange={(e) => set(l.key, { tax: e.target.value as TaxCode })}>
                      {(vatRegistered ? (['18', '8', '0', 'exempt'] as TaxCode[]) : (['exempt'] as TaxCode[])).map((t) => <option key={t} value={t}>{TAX_LABEL[t]}</option>)}
                    </select>
                  </td>
                  <td><input aria-label={`Zbritja ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" placeholder="0" value={l.discount} onChange={(e) => set(l.key, { discount: e.target.value })} /></td>
                  <td className="num">
                    {v ? eur(fromCents(v)) : ''}
                    {v && amounts(l)!.discount > 0n && <div className="text-xs text-slate-500 line-through">{eur(fromCents(amounts(l)!.gross))}</div>}
                  </td>
                  <td>{lines.length > 1 && <button aria-label="Hiq rreshtin" className="text-slate-400 hover:text-red-700" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="px-4 pb-4">
          <button className="btn-secondary py-1" onClick={() => setLines((ls) => [...ls, emptyLine(ls.at(-1)?.tax ?? defaultTax)])}>+ Artikull</button>
          <span className="ml-3 text-xs text-slate-500">Çmimet përfshijnë TVSH-në; Enter në çmim shton rresht të ri.</span>
        </div>
      </div>

      <div className="card space-y-4">
        {devices.length > 1 && (
          <div>
            <label className="label" htmlFor="pos-device">Pajisja</label>
            <select id="pos-device" className="input" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.location}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-1 text-sm">
          {vatPreview.map((g) => (
            <div key={g.tax} className="flex justify-between text-slate-600"><span>TVSH {TAX_LABEL[g.tax]}</span><span className="tabular-nums">{eur(fromCents(g.vat))}</span></div>
          ))}
          {totalDiscount > 0n && (
            <div className="flex justify-between text-slate-600"><span>Zbritje</span><span className="tabular-nums">−{eur(fromCents(totalDiscount))}</span></div>
          )}
          <div className="flex items-baseline justify-between border-t border-slate-200 pt-2">
            <span className="font-medium">Totali</span><span className="text-2xl font-semibold tabular-nums">{eur(fromCents(total))} €</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pos-card">Me kartelë</label>
            <input id="pos-card" className="input text-right" inputMode="decimal" placeholder="0,00" value={card} onChange={(e) => setCard(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="pos-cash">Para të marra</label>
            <input id="pos-cash" className="input text-right" inputMode="decimal" placeholder={eur(fromCents(cashDue > 0n ? cashDue : 0n))} value={cash} onChange={(e) => setCash(e.target.value)} />
          </div>
        </div>
        {cardCents > total && <p className="text-sm text-red-700">Pagesa me kartelë kalon totalin.</p>}
        {change !== null && change > 0n && cardCents <= total && (
          <div className="flex justify-between rounded-md bg-blue-50 p-3 text-blue-900"><span>Kusuri</span><span className="font-semibold tabular-nums">{eur(fromCents(change))} €</span></div>
        )}
        {change !== null && change < 0n && <p className="text-sm text-red-700">Mungojnë {eur(fromCents(-change))} €.</p>}
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button className="btn w-full py-3 text-base" disabled={!canIssue} onClick={issue}>{busy ? 'Duke lëshuar…' : 'Lësho kuponin fiskal'}</button>
      </div>
    </div>
  );
}
