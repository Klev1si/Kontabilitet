'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBusiness, useCan } from '@/components/business-context';
import { api, eur, fiscalUnitPrice } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';
import type { Item } from '@/lib/inventory';
import { STATUS_CLASS, STATUS_LABEL, TAX_LABEL, type FiscalStatus, type TaxCode } from '@/lib/fiscal';

type Device = { id: string; name: string; location: string };
type Book = {
  id: string; deviceId: string; deviceName: string; series: string; firstNo: number; lastNo: number; receivedOn: string; note: string | null;
  active: boolean; size: number; registered: number; voided: number; remaining: number; next: number | null; gaps: number[];
};
type Outage = {
  id: string; deviceId: string; deviceName: string; startedAt: string; endedAt: string | null; reason: string; notice: string | null;
  repairBy: string; registerBy: string; open: boolean; repairOverdue: boolean; registerOverdue: boolean;
  registered: number; voided: number; total: string; late: number;
};
type Paper = {
  id: string; bookId: string; outageId: string; series: string; number: number; issuedAt: string; status: 'registered' | 'void';
  voidReason: string | null; createdAt: string; fiscalCouponId: string | null; couponNo: number | null; total: string | null;
  couponStatus: FiscalStatus | null; date: string | null;
};
type Overview = {
  environment: string | null; rules: { repairHours: number; registerDays: number };
  devices: Device[]; books: Book[]; outages: Outage[]; coupons: Paper[];
};

// ---- Koha në Kosovë: fusha datetime-local lexohet si orë e Prishtinës, jo e shfletuesit ----
const TZ = 'Europe/Belgrade';
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
}).formatToParts(d).map((p) => [p.type, p.value]));
/** ISO → "YYYY-MM-DDTHH:mm" në orën e Kosovës */
const toLocal = (d: Date) => { const p = parts(d); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
/** "YYYY-MM-DDTHH:mm" (ora e Kosovës) → ISO në UTC */
function fromLocal(v: string) {
  const guess = new Date(`${v}:00Z`);
  if (Number.isNaN(guess.getTime())) return null;
  const shown = new Date(`${toLocal(guess)}:00Z`);
  return new Date(guess.getTime() - (shown.getTime() - guess.getTime())).toISOString();
}
const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

// ---- Shumat si në arkë: cent të plotë, gjysmë lart ----
function units(v: string, decimals: number): bigint | null {
  const s = v.trim().replace(',', '.');
  if (!new RegExp(`^\\d{1,12}(\\.\\d{0,${decimals}})?$`).test(s)) return null;
  const [i, f = ''] = s.split('.');
  return BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals));
}
const fromCents = (c: bigint) => (Number(c) / 100).toFixed(2);
type Line = { key: number; itemId?: string; unit?: string; name: string; quantity: string; unitPrice: string; tax: TaxCode };
const lineCents = (l: Line) => {
  const q = units(l.quantity, 3);
  const p = units(l.unitPrice, 4);
  return q === null || p === null ? null : (q * p + 50_000n) / 100_000n;
};
let nextKey = 1;
const emptyLine = (tax: TaxCode): Line => ({ key: nextKey++, name: '', quantity: '1', unitPrice: '', tax });

export default function BackupPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = useCan();
  const vatRegistered = business?.vatRegistered ?? true;
  const defaultTax: TaxCode = vatRegistered ? '18' : 'exempt';
  const [data, setData] = useState<Overview>();
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setData(await api<Overview>(`/businesses/${businessId}/fiscal/backup`)), [businessId]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => {
    api<Item[]>(`/businesses/${businessId}/inventory/items`).then((r) => setItems(r.filter((i) => i.active)), () => {});
  }, [businessId]);

  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(await fn());
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ---- Ndërprerja ----
  const [outDevice, setOutDevice] = useState('');
  const [outStart, setOutStart] = useState(() => toLocal(new Date()));
  const [outReason, setOutReason] = useState('');
  const [endAt, setEndAt] = useState<Record<string, string>>({});
  const [endNotice, setEndNotice] = useState<Record<string, string>>({});

  // ---- Blloku ----
  const [bkDevice, setBkDevice] = useState('');
  const [bkSeries, setBkSeries] = useState('');
  const [bkFirst, setBkFirst] = useState('1');
  const [bkLast, setBkLast] = useState('50');
  const [bkReceived, setBkReceived] = useState(() => toLocal(new Date()).slice(0, 10));
  const [bkNote, setBkNote] = useState('');

  // ---- Kuponi i letrës ----
  const [mode, setMode] = useState<'register' | 'void'>('register');
  const [bookId, setBookId] = useState('');
  const [number, setNumber] = useState('');
  const [issuedAt, setIssuedAt] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [emptyLine(defaultTax)]);
  const [card, setCard] = useState('');
  const [voidOutage, setVoidOutage] = useState('');
  const [voidReason, setVoidReason] = useState('');

  const activeBooks = data?.books.filter((b) => b.active) ?? [];
  const book = activeBooks.find((b) => b.id === bookId) ?? activeBooks[0];
  const bookOutages = data?.outages.filter((o) => o.deviceId === book?.deviceId) ?? [];
  // Numri i radhës rifreskohet kur ndryshon blloku ose pas çdo regjistrimi
  const bookKey = book ? `${book.id}:${book.next}` : '';
  useEffect(() => { if (book) setNumber(book.next ? String(book.next) : ''); }, [bookKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const o = bookOutages[0];
    if (o && !issuedAt) setIssuedAt(toLocal(new Date(o.startedAt)));
  }, [bookOutages, issuedAt]);

  const filled = lines.filter((l) => l.name.trim() || l.unitPrice.trim());
  const total = filled.reduce((s, l) => s + (lineCents(l) ?? 0n), 0n);
  const invalid = filled.some((l) => !l.name.trim() || !lineCents(l));
  const cardCents = units(card || '0', 2) ?? 0n;
  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  function pickItem(key: number, v: string) {
    const it = items.find((i) => `${i.code} · ${i.name}` === v);
    if (!it) return set(key, { name: v, itemId: undefined, unit: undefined });
    const tax: TaxCode = vatRegistered ? (String(Number(it.vatRate)) as TaxCode) : 'exempt';
    set(key, { name: it.name, itemId: it.id, unit: it.unit, unitPrice: String(Number(it.salePrice) || ''), tax });
  }

  const register = () => act(async () => {
    const iso = fromLocal(issuedAt);
    if (!iso) throw new Error('Shëno kohën e shkruar në kuponin e letrës');
    const payments = [];
    if (total - cardCents > 0n) payments.push({ kind: 'cash', amount: fromCents(total - cardCents) });
    if (cardCents > 0n) payments.push({ kind: 'card', amount: fromCents(cardCents) });
    const c = await api<{ couponNo: number; status: FiscalStatus }>(`/businesses/${businessId}/fiscal/backup/coupons`, {
      method: 'POST',
      json: {
        bookId: book!.id, number: Number(number), issuedAt: iso, payments,
        items: filled.map((l) => ({ itemId: l.itemId ?? null, name: l.name.trim(), ...(l.unit ? { unit: l.unit } : {}), quantity: l.quantity, unitPrice: l.unitPrice, tax: l.tax })),
      },
    });
    setLines([emptyLine(defaultTax)]);
    setCard('');
    return `Kuponi i letrës ${book!.series} ${number} u regjistrua si kupon fiskal nr. ${c.couponNo} (${STATUS_LABEL[c.status].toLowerCase()}).`;
  });

  const voidIt = () => act(async () => {
    await api(`/businesses/${businessId}/fiscal/backup/void`, {
      method: 'POST', json: { bookId: book!.id, outageId: voidOutage || bookOutages[0]?.id, number: Number(number), reason: voidReason },
    });
    setVoidReason('');
    return `Kuponi ${book!.series} ${number} u shënua i prishur.`;
  });

  const openOutages = useMemo(() => data?.outages.filter((o) => o.open) ?? [], [data]);

  if (!data) return <p className="text-sm text-slate-500">{error ?? 'Duke ngarkuar…'}</p>;
  const devices = data.devices;
  const canRegister = can('fiscal.backup') && !!book && !busy && Number(number) > 0 && !!issuedAt;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link className="text-sm text-blue-700 hover:underline" href={`/b/${businessId}/fiscal`}>← Fiskalizimi</Link>
          <h1 className="text-2xl font-semibold">Blloku rezervë i kuponëve</h1>
          <p className="max-w-3xl text-sm text-slate-500">
            Kur arka fiskale nuk punon, shitja shkruhet në kupon letre nga blloku i vulosur nga ATK-ja. Pasi arka të rregullohet,
            çdo kupon letre regjistrohet këtu me kohën e shkruar në të: bëhet kupon fiskal, hyn në libër, TVSH dhe magazinë në atë ditë.
            Kuponi i prishur shënohet që numrat të mos kenë vrima.
          </p>
        </div>
        <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
      </div>

      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        Afatet e përdorura: pajisja rregullohet brenda {data.rules.repairHours} orëve, kuponët e letrës regjistrohen brenda {data.rules.registerDays} ditëve
        pas këtij afati. Janë marrë nga udhëzuesit për Sistemin Elektronik Fiskal, jo nga teksti zyrtar i ATK-së: kontrolloji me rregulloren në fuqi.
        Lidhja me numrin e letrës ruhet vetëm këtu; te ATK-ja kuponi shkon me kohën origjinale dhe ATK-ja mund ta refuzojë kohën e vjetër.
      </p>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {openOutages.map((o) => (
        <div key={o.id} className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <div className="font-medium">{o.deviceName} është jashtë funksionit që nga {when(o.startedAt)} · {o.reason}</div>
          <div className="mt-1">
            Afati për rregullim: {when(o.repairBy)}{o.repairOverdue && <strong> (ka kaluar)</strong>} · regjistrimi i kuponëve të letrës deri më {when(o.registerBy)}.
            Arka nuk lëshon kuponë derisa ndërprerja të mbyllet.
          </div>
          {can('fiscal.backup') && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div>
                <label className="label" htmlFor={`end-${o.id}`}>Arka u rregullua më</label>
                <input id={`end-${o.id}`} type="datetime-local" className="input max-w-56" value={endAt[o.id] ?? toLocal(new Date())}
                  onChange={(e) => setEndAt({ ...endAt, [o.id]: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor={`notice-${o.id}`}>Shënim (servisi, njoftimi te ATK)</label>
                <input id={`notice-${o.id}`} className="input max-w-72" value={endNotice[o.id] ?? ''} onChange={(e) => setEndNotice({ ...endNotice, [o.id]: e.target.value })} />
              </div>
              <button className="btn" disabled={busy} onClick={() => act(async () => {
                await api(`/businesses/${businessId}/fiscal/backup/outages/${o.id}`, {
                  method: 'PATCH', json: { endedAt: fromLocal(endAt[o.id] ?? toLocal(new Date())), ...(endNotice[o.id] ? { notice: endNotice[o.id] } : {}) },
                });
                return `Ndërprerja u mbyll; ${o.deviceName} lëshon sërish kuponë. Regjistro kuponët e letrës që mbeten.`;
              })}>Mbyll ndërprerjen</button>
            </div>
          )}
        </div>
      ))}

      {/* 1. Regjistrimi i kuponëve të letrës */}
      {can('fiscal.backup') && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Kuponi i letrës</h2>
            <div className="flex gap-1 text-sm">
              <button className={mode === 'register' ? 'btn py-1' : 'btn-secondary py-1'} onClick={() => setMode('register')}>Regjistro shitjen</button>
              <button className={mode === 'void' ? 'btn py-1' : 'btn-secondary py-1'} onClick={() => setMode('void')}>Shëno të prishur</button>
            </div>
          </div>
          {activeBooks.length === 0 ? (
            <p className="text-sm text-slate-600">Nuk ka bllok aktiv. Shto bllokun e vulosur më poshtë.</p>
          ) : bookOutages.length === 0 ? (
            <p className="text-sm text-slate-600">Shëno më parë ndërprerjen e arkës {book?.deviceName}: kuponi i letrës duhet të bjerë brenda saj.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-3">
                <div>
                  <label className="label" htmlFor="bp-book">Blloku</label>
                  <select id="bp-book" className="input max-w-72" value={book?.id} onChange={(e) => { setBookId(e.target.value); setIssuedAt(''); }}>
                    {activeBooks.map((b) => <option key={b.id} value={b.id}>{b.series} {b.firstNo}–{b.lastNo} · {b.deviceName}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="bp-no">Numri në letër</label>
                  <input id="bp-no" className="input max-w-28 text-right" inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value)} />
                </div>
                {mode === 'register' ? (
                  <div>
                    <label className="label" htmlFor="bp-time">Data dhe ora në letër</label>
                    <input id="bp-time" type="datetime-local" className="input max-w-56" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="label" htmlFor="bp-outage">Ndërprerja</label>
                      <select id="bp-outage" className="input max-w-72" value={voidOutage || bookOutages[0]?.id} onChange={(e) => setVoidOutage(e.target.value)}>
                        {bookOutages.map((o) => <option key={o.id} value={o.id}>{when(o.startedAt)} – {o.endedAt ? when(o.endedAt) : 'e hapur'}</option>)}
                      </select>
                    </div>
                    <div className="min-w-64 flex-1">
                      <label className="label" htmlFor="bp-reason">Arsyeja</label>
                      <input id="bp-reason" className="input" placeholder="p.sh. u shkrua gabim, u gris" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
                    </div>
                  </>
                )}
              </div>

              {mode === 'register' ? (
                <>
                  <datalist id="bp-items">{items.map((i) => <option key={i.id} value={`${i.code} · ${i.name}`}>{fiscalUnitPrice(i.salePrice)} €</option>)}</datalist>
                  <table className="table">
                    <thead><tr><th>Artikulli</th><th className="w-24 num">Sasia</th><th className="w-32 num">Çmimi me TVSH</th><th className="w-36">TVSH</th><th className="w-28 num">Vlera</th><th className="w-8" /></tr></thead>
                    <tbody>
                      {lines.map((l, idx) => {
                        const v = lineCents(l);
                        return (
                          <tr key={l.key}>
                            <td>
                              <input aria-label={`Artikulli ${idx + 1}`} className="input py-1" list="bp-items" value={l.name} placeholder="Si në kuponin e letrës" onChange={(e) => pickItem(l.key, e.target.value)} />
                              {l.itemId && <div className="text-xs text-slate-500">del nga magazina</div>}
                            </td>
                            <td><input aria-label={`Sasia ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} /></td>
                            <td><input aria-label={`Çmimi ${idx + 1}`} className="input py-1 text-right" inputMode="decimal" placeholder="0,00" value={l.unitPrice} onChange={(e) => set(l.key, { unitPrice: e.target.value })} /></td>
                            <td>
                              <select aria-label={`TVSH ${idx + 1}`} className="input py-1" value={l.tax} onChange={(e) => set(l.key, { tax: e.target.value as TaxCode })}>
                                {(vatRegistered ? (['18', '8', '0', 'exempt'] as TaxCode[]) : (['exempt'] as TaxCode[])).map((t) => <option key={t} value={t}>{TAX_LABEL[t]}</option>)}
                              </select>
                            </td>
                            <td className="num">{v ? eur(fromCents(v)) : ''}</td>
                            <td>{lines.length > 1 && <button aria-label="Hiq rreshtin" className="text-slate-400 hover:text-red-700" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <button className="btn-secondary py-1" onClick={() => setLines((ls) => [...ls, emptyLine(ls.at(-1)?.tax ?? defaultTax)])}>+ Artikull</button>
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="label" htmlFor="bp-card">Me kartelë</label>
                        <input id="bp-card" className="input max-w-32 text-right" inputMode="decimal" placeholder="0,00" value={card} onChange={(e) => setCard(e.target.value)} />
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Me para në dorë {eur(fromCents(total - cardCents > 0n ? total - cardCents : 0n))}</div>
                        <div className="text-2xl font-semibold tabular-nums">{eur(fromCents(total))} €</div>
                      </div>
                      <button className="btn" disabled={!canRegister || filled.length === 0 || invalid || total <= 0n || cardCents > total} onClick={register}>
                        {busy ? 'Duke regjistruar…' : 'Regjistro si kupon fiskal'}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <button className="btn" disabled={!canRegister || voidReason.trim().length < 3} onClick={voidIt}>Shëno të prishur</button>
              )}
            </>
          )}
        </section>
      )}

      {/* 2. Ndërprerjet */}
      <section className="card space-y-3 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-lg font-semibold">Ndërprerjet e arkës</h2>
        </div>
        {data.outages.length === 0 ? <p className="px-4 text-sm text-slate-500">Asnjë ndërprerje e shënuar.</p> : (
          <table className="table">
            <thead><tr><th>Pajisja</th><th>Nga – deri</th><th>Arsyeja</th><th>Rregullimi deri</th><th>Regjistrimi deri</th><th className="num">Kuponë</th><th className="num">Shuma</th><th className="w-8" /></tr></thead>
            <tbody>
              {data.outages.map((o) => (
                <tr key={o.id}>
                  <td>{o.deviceName}</td>
                  <td className="whitespace-nowrap">{when(o.startedAt)} – {o.endedAt ? when(o.endedAt) : <span className="font-medium text-red-700">e hapur</span>}</td>
                  <td>{o.reason}{o.notice && <div className="text-xs text-slate-500">{o.notice}</div>}</td>
                  <td className={o.repairOverdue ? 'text-red-700' : ''}>{when(o.repairBy)}{o.repairOverdue && <div className="text-xs">mbi afat</div>}</td>
                  <td className={o.registerOverdue && o.open ? 'text-red-700' : ''}>{when(o.registerBy)}{o.late > 0 && <div className="text-xs text-amber-800">{o.late} të regjistruar me vonesë</div>}</td>
                  <td className="num">{o.registered}{o.voided > 0 && <span className="text-xs text-slate-500"> + {o.voided} të prishur</span>}</td>
                  <td className="num">{eur(o.total)}</td>
                  <td>{can('fiscal.manage') && o.registered + o.voided === 0 && (
                    <button aria-label="Fshi ndërprerjen" className="text-slate-400 hover:text-red-700" disabled={busy}
                      onClick={() => confirm('Të fshihet ndërprerja?') && act(async () => { await api(`/businesses/${businessId}/fiscal/backup/outages/${o.id}`, { method: 'DELETE' }); return 'Ndërprerja u fshi.'; })}>×</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {can('fiscal.backup') && devices.length > 0 && (
          <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 p-4">
            <div>
              <label className="label" htmlFor="o-device">Pajisja</label>
              <select id="o-device" className="input max-w-56" value={outDevice || devices[0].id} onChange={(e) => setOutDevice(e.target.value)}>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.location}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="o-start">Nuk punon që nga</label>
              <input id="o-start" type="datetime-local" className="input max-w-56" value={outStart} onChange={(e) => setOutStart(e.target.value)} />
            </div>
            <div className="min-w-64 flex-1">
              <label className="label" htmlFor="o-reason">Arsyeja</label>
              <input id="o-reason" className="input" placeholder="p.sh. mungesë rryme, prishje e printerit" value={outReason} onChange={(e) => setOutReason(e.target.value)} />
            </div>
            <button className="btn-secondary" disabled={busy || outReason.trim().length < 3} onClick={() => act(async () => {
              await api(`/businesses/${businessId}/fiscal/backup/outages`, {
                method: 'POST', json: { deviceId: outDevice || devices[0].id, startedAt: fromLocal(outStart), reason: outReason },
              });
              setOutReason('');
              return 'Ndërprerja u shënua. Shitjet shkruhen në bllokun rezervë.';
            })}>Shëno ndërprerjen</button>
          </div>
        )}
      </section>

      {/* 3. Blloqet */}
      <section className="card space-y-3 p-0">
        <h2 className="px-4 pt-4 text-lg font-semibold">Blloqet e vulosura</h2>
        {data.books.length === 0 ? <p className="px-4 text-sm text-slate-500">Asnjë bllok i regjistruar.</p> : (
          <table className="table">
            <thead><tr><th>Seria</th><th>Numrat</th><th>Pajisja</th><th>Marrë më</th><th className="num">Regjistruar</th><th className="num">Të prishur</th><th className="num">Mbeten</th><th>Radhës</th><th /></tr></thead>
            <tbody>
              {data.books.map((b) => (
                <tr key={b.id} className={b.active ? '' : 'text-slate-400'}>
                  <td className="font-medium">{b.series}{b.note && <div className="text-xs font-normal text-slate-500">{b.note}</div>}</td>
                  <td>{b.firstNo}–{b.lastNo}</td>
                  <td>{b.deviceName}</td>
                  <td>{fmtDate(b.receivedOn)}</td>
                  <td className="num">{b.registered}</td>
                  <td className="num">{b.voided}</td>
                  <td className="num">{b.remaining}</td>
                  <td>
                    {b.next ?? 'mbushur'}
                    {b.gaps.length > 0 && <div className="text-xs text-red-700">Mungojnë: {b.gaps.join(', ')}</div>}
                  </td>
                  <td className="whitespace-nowrap text-right">
                    {can('fiscal.manage') && (
                      <>
                        <button className="text-xs text-blue-700 hover:underline" disabled={busy} onClick={() => act(async () => {
                          await api(`/businesses/${businessId}/fiscal/backup/books/${b.id}`, { method: 'PATCH', json: { active: !b.active } });
                          return b.active ? `Blloku ${b.series} u çaktivizua.` : `Blloku ${b.series} u aktivizua.`;
                        })}>{b.active ? 'Çaktivizo' : 'Aktivizo'}</button>
                        {b.registered + b.voided === 0 && (
                          <button aria-label="Fshi bllokun" className="ml-2 text-slate-400 hover:text-red-700" disabled={busy}
                            onClick={() => confirm(`Të fshihet blloku ${b.series}?`) && act(async () => { await api(`/businesses/${businessId}/fiscal/backup/books/${b.id}`, { method: 'DELETE' }); return 'Blloku u fshi.'; })}>×</button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {can('fiscal.manage') && devices.length > 0 && (
          <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 p-4">
            <div>
              <label className="label" htmlFor="b-device">Pajisja</label>
              <select id="b-device" className="input max-w-56" value={bkDevice || devices[0].id} onChange={(e) => setBkDevice(e.target.value)}>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="b-series">Seria</label>
              <input id="b-series" className="input max-w-24" value={bkSeries} onChange={(e) => setBkSeries(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="b-first">Nga nr.</label>
              <input id="b-first" className="input max-w-24 text-right" inputMode="numeric" value={bkFirst} onChange={(e) => setBkFirst(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="b-last">Deri nr.</label>
              <input id="b-last" className="input max-w-24 text-right" inputMode="numeric" value={bkLast} onChange={(e) => setBkLast(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="b-received">Vulosur / marrë më</label>
              <input id="b-received" type="date" className="input max-w-40" value={bkReceived} onChange={(e) => setBkReceived(e.target.value)} />
            </div>
            <div className="min-w-48 flex-1">
              <label className="label" htmlFor="b-note">Shënim</label>
              <input id="b-note" className="input" value={bkNote} onChange={(e) => setBkNote(e.target.value)} />
            </div>
            <button className="btn-secondary" disabled={busy || !bkSeries.trim()} onClick={() => act(async () => {
              await api(`/businesses/${businessId}/fiscal/backup/books`, {
                method: 'POST', json: { deviceId: bkDevice || devices[0].id, series: bkSeries, firstNo: bkFirst, lastNo: bkLast, receivedOn: bkReceived, note: bkNote },
              });
              setBkSeries('');
              setBkNote('');
              return 'Blloku u shtua.';
            })}>Shto bllokun</button>
          </div>
        )}
      </section>

      {/* 4. Kuponët e letrës */}
      <section className="card space-y-3 p-0">
        <h2 className="px-4 pt-4 text-lg font-semibold">Kuponët e letrës</h2>
        {data.coupons.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">Asnjë kupon letre i shënuar.</p> : (
          <table className="table">
            <thead><tr><th>Letra</th><th>Koha në letër</th><th>Kuponi fiskal</th><th>Data në libër</th><th>ATK</th><th className="num">Shuma</th></tr></thead>
            <tbody>
              {data.coupons.map((c) => (
                <tr key={c.id}>
                  <td className="font-medium">{c.series} {c.number}</td>
                  <td>{c.status === 'registered' ? when(c.issuedAt) : '—'}</td>
                  <td>
                    {c.status === 'registered'
                      ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.fiscalCouponId}`}>Nr. {c.couponNo}</Link>
                      : <span className="text-slate-500">I prishur: {c.voidReason}</span>}
                  </td>
                  <td>{c.date ? fmtDate(c.date) : ''}</td>
                  <td>{c.couponStatus && <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLASS[c.couponStatus]}`}>{STATUS_LABEL[c.couponStatus]}</span>}</td>
                  <td className="num">{c.total ? eur(c.total) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
