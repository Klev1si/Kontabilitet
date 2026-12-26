'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, eur, fiscalUnitPrice } from '@/lib/api';
import type { Item } from '@/lib/inventory';

type PosItem = Pick<Item, 'id' | 'code' | 'barcode' | 'name' | 'unit' | 'vatRate' | 'salePrice' | 'packs'> & {branchPrices?:Record<string,string>|null};
import { TAX_LABEL, type Coupon, type FiscalDevice, type FiscalSettings, type PaymentKind, type TaxCode } from '@/lib/fiscal';
import { offlineMessage } from './language';
import { enqueue, endOutage, outageStart, isConnectionError, newClientId, type OfflineSale } from '@/lib/offline-pos';
import { findItem } from '@/lib/barcode';
import dynamic from 'next/dynamic';

const CameraScanner = dynamic(() => import('./camera-scanner'), { ssr: false });

/** Sinjal i shkurtër kur barkodi nuk njihet (arkëtari shpesh nuk shikon ekranin gjatë skanimit). */
function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    o.frequency.value = 330;
    o.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.25);
    o.onended = () => ctx.close();
  } catch { /* pa zë */ }
}

type Line = { key: number; weighed?: boolean; itemId?: string; code?: string; unit?: string; categoryId?: number; name: string; quantity: string; unitPrice: string; tax: TaxCode; discount: string };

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

export function Pos({ sr, catalog, businessId, devices, vatRegistered, canPrice, cameraAllowed, onIssued, onQueued }: {
  sr: boolean;
  catalog?: FiscalSettings['catalog'];
  cameraAllowed: boolean;
  businessId: string; devices: FiscalDevice[]; vatRegistered: boolean; onIssued: (c: Coupon) => void;
  /** Mund të ndryshojë çmimin, të japë zbritje dhe të shesë artikuj jashtë listës (mbikëqyrësi, kontabilisti) */
  canPrice: boolean;
  /** Serveri nuk u arrit: shitja u ruajt në shfletues dhe pret kuponin fiskal */
  onQueued: (s: OfflineSale) => void;
}) {
  const t = (sq: string, latin: string) => sr ? latin : sq;
  const defaultTax: TaxCode = vatRegistered ? '18' : 'exempt';
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? '');
  const [lines, setLines] = useState<Line[]>([emptyLine(defaultTax)]);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [baseItems, setItems] = useState<PosItem[]>([]);
  const branch=devices.find(d=>d.id===deviceId)?.branchId;
  const items=useMemo(()=>baseItems.map(item=>{
    const price=branch?item.branchPrices?.[String(branch)]:null;
    return price?{...item,salePrice:price}:item;
  }),[baseItems,branch]);
  const [search, setSearch] = useState('');
  const [last, setLast] = useState<number>();
  const scanRef = useRef<HTMLInputElement>(null);
  // Arkëtari: vetëm nga lista, me çmimin e listës (kontrollohet edhe në server)
  const locked = !canPrice && items.length > 0;
  const focusScan = useCallback(() => setTimeout(() => scanRef.current?.focus(), 0), []);

  useEffect(() => {
    // Vetëm artikujt aktivë me çmimin e shitjes (pa kosto e gjendje), edhe për arkëtarin
    api<PosItem[]>(`/businesses/${businessId}/fiscal/items`).then(setItems, () => {});
  }, [businessId]);

  /**
   * Barkodi nga lexuesi (ose i peshores), kodi ose emri; "3*barkodi" shet 3 copë.
   * I njëjti artikull rrit sasinë; artikujt e peshuar dalin gjithmonë në rresht të veçantë.
   */
  function addItem(term: string, source: 'input' | 'camera' = 'input') {
    const r = findItem(items, term, source);
    if (!r) return;
    setSearch('');
    if (source === 'input') focusScan();
    if ('error' in r) {
      beep();
      return setError(r.error);
    }
    setError(undefined);
    const it = r.item;
    const tax: TaxCode = vatRegistered ? (String(Number(it.vatRate)) as TaxCode) : 'exempt';
    setLines((ls) => {
      const same = !r.weighed && ls.find((l) => l.itemId === it.id && !l.weighed);
      if (same) {
        setLast(same.key);
        const q = Number(same.quantity.replace(',', '.') || '0') + Number(r.quantity);
        return ls.map((l) => (l === same ? { ...l, quantity: String(Number(q.toFixed(3))) } : l));
      }
      const line: Line = {
        key: nextKey++, weighed: r.weighed, itemId: it.id, code: it.code, unit: it.unit, name: it.name, quantity: r.quantity,
        unitPrice: String(Number(it.salePrice) || ''), tax, discount: '',
      };
      setLast(line.key);
      const rest = ls.filter((l) => l.name.trim() || l.unitPrice.trim());
      return [...rest, line];
    });
    return it.name;
  }

  useEffect(() => { if (items.length) focusScan(); }, [items.length, focusScan]);
  // Lexuesi "shkruan" barkodin si tastierë: kur kursori s'është në asnjë fushë, shkronjat shkojnë te kërkimi
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
      if (!typing && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) scanRef.current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
  const selectedDevice = devices.find(d => d.id === deviceId);
  const certificate = selectedDevice?.certificate;
  const canIssue = !busy && !!selectedDevice && !certificate?.blocked && filled.length > 0 && !invalid && total > 0n && cardCents <= total && change !== null && change >= 0n;

  const vatPreview = useMemo(() => {
    const by = new Map<TaxCode, bigint>();
    for (const l of filled) by.set(l.tax, (by.get(l.tax) ?? 0n) + (lineCents(l) ?? 0n));
    return [...by].map(([tax, gross]) => {
      const r = BigInt(tax === '18' ? 18 : tax === '8' ? 8 : 0);
      const vat = r === 0n ? 0n : (gross * r * 2n + 100n + r) / ((100n + r) * 2n);
      return { tax, gross, vat };
    });
  }, [filled]);

  const uncertain = useRef<{ fingerprint: string; clientId: string; soldAt: string } | null>(null);
  const submitting = useRef(false);
  async function issue() {
    if (submitting.current) return;
    submitting.current = true;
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
        itemId: l.itemId ?? null, ...(l.categoryId ? { categoryId: l.categoryId } : {}), name: l.name.trim(), ...(l.unit ? { unit: l.unit } : {}), quantity: l.quantity, unitPrice: l.unitPrice, tax: l.tax,
        ...(l.discount.trim() ? { discountPercent: l.discount.trim().replace(',', '.') } : {}),
      })),
    };
    const fingerprint = JSON.stringify([businessId, sale.deviceId, sale.payments, sale.items]);
    const previous = uncertain.current?.fingerprint === fingerprint ? uncertain.current : null;
    if (previous) sale.clientId = previous.clientId;
    const soldAt = previous?.soldAt ?? new Date().toISOString();
    const reset = () => {
      uncertain.current = null;
      setLines([emptyLine(defaultTax)]);
      setCash('');
      setCard('');
      setLast(undefined);
      focusScan();
    };
    try {
      if (!navigator.onLine) throw new TypeError('offline');
      // Pa përgjigje brenda 15 sekondave: trajtohet si pa lidhje (ID-ja e mbron nga dyfishimi)
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      const c = await api<Coupon>(`/businesses/${businessId}/fiscal/coupons`, { method: 'POST', json: sale, signal: ctrl.signal })
        .finally(() => clearTimeout(timer));
      reset();
      endOutage(businessId);
      onIssued(c);
    } catch (e) {
      if (isConnectionError(e) || (e as Error).name === 'AbortError') {
        const queuedSale: OfflineSale = {
          outageAt: outageStart(businessId, soldAt),
          ...sale, soldAt, total: fromCents(total), deviceName: devices.find((d) => d.id === deviceId)?.name ?? '',
        };
        try {
          await enqueue(businessId, queuedSale);
        } catch (err) {
          uncertain.current = { fingerprint, clientId: sale.clientId, soldAt };
          setError(offlineMessage((err as Error).message, sr) + t(' Shitja nuk është konfirmuar. Kontrollo kuponët përpara se ta përsëritësh.',
            ' Prodaja nije potvrđena. Proverite račune pre ponovnog pokušaja.'));
          return;
        }
        reset();
        onQueued(queuedSale);
      } else {
        setError((e as Error).message);
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  // F12: lësho kuponin pa prekur miun
  const issueRef = useRef<() => void>(undefined);
  issueRef.current = canIssue ? issue : undefined;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F12' && issueRef.current) { e.preventDefault(); issueRef.current(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (devices.length === 0) {
    return <div className="card text-sm text-slate-600">{t('Nuk ka pajisje fiskale aktive në mjedisin aktual. Regjistro një te “Pajisjet”.', 'U trenutnom okruženju nema aktivnih fiskalnih uređaja. Registrujte uređaj u odeljku „Uređaji“.')}</div>;
  }

  return (
    <div lang={sr ? 'sr-Latn' : 'sq'} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card space-y-3 p-0">
        {items.length > 0 && (
          <div className="px-4 pt-4">
            <input ref={scanRef} aria-label={t('Kërko artikull', 'Traži artikal')} className="input text-lg" list="pos-items" autoComplete="off" placeholder={t('Skano barkodin ose shkruaj kodin / emrin, pastaj Enter (3*barkodi = 3 copë)', 'Skeniraj barkod ili unesi šifru / naziv, pa Enter')}
              value={search} onChange={(e) => { const v = e.target.value; if (items.some((i) => `${i.code} · ${i.name}` === v)) addItem(v); else setSearch(v); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(search); } }} />
            <datalist id="pos-items">{items.map((i) => <option key={i.id} value={`${i.code} · ${i.name}`}>{fiscalUnitPrice(i.salePrice)} €</option>)}</datalist>
          </div>
        )}
            {!busy&&items.some(i=>i.packs?.length)&&<select className="input" aria-label="Shit paketim" value="" onChange={e=>{if(e.target.value)addItem(e.target.value)}}>
              <option value="">Shit paketim</option>
              {items.flatMap(i=>i.packs?.map(p=><option key={p.barcode} value={p.barcode}>{i.name} · {p.label} ({Number(p.factor)} {i.unit})</option>)??[])}
            </select>}
        {cameraAllowed && !busy && devices.some((d) => d.id === deviceId && d.active && d.environment === 'simulation') && (
          <div className="px-4">

            <CameraScanner key={deviceId} onScan={(code) => addItem(code, 'camera')} />
            {!items.length && <p className="text-sm text-amber-800">Lista e artikujve nuk është ngarkuar ose është bosh. Kontrollo artikujt aktivë te Inventari.</p>}
          </div>
        )}
        <div className="overflow-x-auto"><table className="table">
          <thead>
            <tr><th>{t('Artikulli', 'Artikal')}</th><th className="w-24 num">{t('Sasia', 'Količina')}</th><th className="w-32 num">{t('Çmimi me TVSH', 'Cena sa PDV-om')}</th><th className="w-36">{t('TVSH', 'PDV')}</th><th className="w-20 num">{t('Zbr. %', 'Popust %')}</th><th className="w-28 num">{t('Vlera', 'Iznos')}</th><th className="w-8" /></tr>
          </thead>
          <tbody>
            {lines.filter((l) => !locked || l.itemId).map((l, idx) => {
              const v = lineCents(l);
              return (
                <tr key={l.key} className={l.key === last ? 'bg-blue-50' : ''}>
                  <td>
                    {locked
                      ? <div className="py-1 font-medium">{l.name}</div>
                      : <input aria-label={`Artikulli ${idx + 1}`} className="input py-1" value={l.name} placeholder="Kafe makiato" onChange={(e) => set(l.key, { name: e.target.value })} />}
                    {catalog && <div className="mt-1 grid min-w-40 gap-1 text-xs">
                      {l.itemId ? <span>{t('Njësia', 'Jedinica')} · {l.unit}</span> :
                        <select className="w-full rounded border p-1" aria-label={t('Njësia', 'Jedinica') + ' ' + (idx+1)}
                          value={l.unit ?? 'copë'} onChange={e => set(l.key, { unit: e.target.value })}>
                          {catalog.units.map(u => <option key={u.id} value={u.code === 'CP' ? 'copë' : u.code}>{u.code} · {u.label}</option>)}
                        </select>}
                      <select className="w-full max-w-56 rounded border p-1" aria-label={t('Kategoria', 'Kategorija') + ' ' + (idx+1)}
                        value={l.categoryId ?? 1} onChange={e => set(l.key, { categoryId: Number(e.target.value) })}>
                        {catalog.categories.map(c => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
                      </select>
                    </div>}
                    {l.code && <div className="text-xs text-slate-500">{l.code}{l.weighed ? t(' · i peshuar', ' · izmereno') : ''} · {t('del nga magazina', 'izlaz iz skladišta')}</div>}
                  </td>
                  <td><input aria-label={`Sasia ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} /></td>
                  <td>{locked ? <div className="num py-1">{fiscalUnitPrice(l.unitPrice)}</div> : <input aria-label={`Çmimi ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.unitPrice} placeholder="0,00"
                    onChange={(e) => set(l.key, { unitPrice: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter' && idx === lines.length - 1) setLines((ls) => [...ls, emptyLine(l.tax)]); }} />}</td>
                  <td>
                    {locked ? <div className="py-1">{TAX_LABEL[l.tax]}</div> : <select aria-label={`TVSH ${idx + 1}`} className="input py-1" value={l.tax} onChange={(e) => set(l.key, { tax: e.target.value as TaxCode })}>
                      {(vatRegistered ? (['18', '8', '0', 'exempt'] as TaxCode[]) : (['exempt'] as TaxCode[])).map((t) => <option key={t} value={t}>{TAX_LABEL[t]}</option>)}
                    </select>}
                  </td>
                  <td>{locked ? <div className="num py-1 text-slate-400">—</div> : <input aria-label={`Zbritja ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" placeholder="0" value={l.discount} onChange={(e) => set(l.key, { discount: e.target.value })} />}</td>
                  <td className="num">
                    {v ? eur(fromCents(v)) : ''}
                    {v && amounts(l)!.discount > 0n && <div className="text-xs text-slate-500 line-through">{eur(fromCents(amounts(l)!.gross))}</div>}
                  </td>
                  <td>{(lines.length > 1 || locked) && <button aria-label={t('Hiq rreshtin', 'Ukloni stavku')} className="text-slate-400 hover:text-red-700" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {locked && !filled.length && <p className="px-4 text-center text-sm text-slate-500">{t('Skano artikullin e parë.', 'Skeniraj prvi artikal.')}</p>}
        <div className="px-4 pb-4">
          {!locked && <button className="btn-secondary mr-3 py-1" onClick={() => setLines((ls) => [...ls, emptyLine(ls.at(-1)?.tax ?? defaultTax)])}>{t('+ Artikull', '+ Artikal')}</button>}
          <span className="text-xs text-slate-500">
            {sr ? (locked ? 'Cene su iz kataloga. Samo nadzornik može da menja cenu ili odobri popust.' : 'Cene uključuju PDV. Enter u polju za cenu dodaje stavku.') : locked ? 'Çmimet merren nga lista e artikujve; ndryshimin e çmimit dhe zbritjet i bën mbikëqyrësi i arkave.' : 'Çmimet përfshijnë TVSH-në; Enter në çmim shton rresht të ri.'}
            {' '}{t('F12 lëshon kuponin.', 'F12 izdaje račun.')}
          </span>
        </div>
      </div>

      <div className="card space-y-4">
        {devices.length > 1 && (
          <div>
            <label className="label" htmlFor="pos-device">{t('Pajisja', 'Uređaj')}</label>
            <select id="pos-device" className="input" disabled={busy} value={deviceId} onChange={e=>{
              const target=devices.find(d=>d.id===e.target.value);
              if(target?.branchId!==branch){
                if(lines.some(l=>l.name.trim()||l.unitPrice.trim())&&!window.confirm(sr?'Promena poslovnice briše trenutnu prodaju. Nastaviti?':'Ndërrimi i degës zbraz shportën. Vazhdo?'))return;
                setLines([emptyLine(defaultTax)]);setCash('');setCard('');setLast(undefined);setSearch('');setError(undefined);
              }
              setDeviceId(e.target.value);
            }}>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.location}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-1 text-sm">
          {vatPreview.map((g) => (
            <div key={g.tax} className="flex justify-between text-slate-600"><span>{t('TVSH', 'PDV')} {TAX_LABEL[g.tax]}</span><span className="tabular-nums">{eur(fromCents(g.vat))}</span></div>
          ))}
          {totalDiscount > 0n && (
            <div className="flex justify-between text-slate-600"><span>{t('Zbritje', 'Popust')}</span><span className="tabular-nums">−{eur(fromCents(totalDiscount))}</span></div>
          )}
          <div className="flex items-baseline justify-between border-t border-slate-200 pt-2">
            <span className="font-medium">{t('Totali', 'Ukupno')}</span><span className="text-2xl font-semibold tabular-nums">{eur(fromCents(total))} €</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pos-card">{t('Me kartelë', 'Karticom')}</label>
            <input id="pos-card" className="input text-right" inputMode="decimal" placeholder="0,00" value={card} onChange={(e) => setCard(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="pos-cash">{t('Para të marra', 'Primljeno')}</label>
            <input id="pos-cash" className="input text-right" onKeyDown={(e) => { if (e.key === 'Enter' && canIssue) issue(); }} inputMode="decimal" placeholder={eur(fromCents(cashDue > 0n ? cashDue : 0n))} value={cash} onChange={(e) => setCash(e.target.value)} />
          </div>
        </div>
        {cardCents > total && <p className="text-sm text-red-700">{t('Pagesa me kartelë kalon totalin.', 'Iznos plaćen karticom prelazi ukupan iznos.')}</p>}
        {change !== null && change > 0n && cardCents <= total && (
          <div className="flex justify-between rounded-md bg-blue-50 p-3 text-blue-900"><span>{t('Kusuri', 'Kusur')}</span><span className="font-semibold tabular-nums">{eur(fromCents(change))} €</span></div>
        )}
        {change !== null && change < 0n && <p className="text-sm text-red-700">{t('Mungojnë', 'Nedostaje')} {eur(fromCents(-change))} €.</p>}
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {(certificate?.blocked || certificate?.status === 'expiring') && (
          <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{certificate.label}. {certificate.blocked && 'Lëshimi është bllokuar.'}</p>
        )}
        <button className="btn w-full py-3 text-base" disabled={!canIssue} onClick={issue}>{busy ? t('Duke lëshuar…', 'Izdavanje…') : t('Lësho kuponin fiskal (F12)', 'Izdaj fiskalni račun (F12)')}</button>
      </div>
    </div>
  );
}
