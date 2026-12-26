'use client';

import { usePosLanguage, type PosLanguage } from '../language';
import { VirtualPrinter } from '../virtual-printer';
import { couponCanvas, preparePrinter, usePrinters } from '../dining-print';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { receiptQr, usePaperWidth, widths } from '../paper';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, fiscalUnitPrice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ENV_LABEL, PAYMENT_LABEL, STATUS_CLASS, TAX_LETTER, kosovoTime, type Coupon, type PaymentKind } from '@/lib/fiscal';

const qty = (v: string) => String(Number(v)).replace('.', ',');

// Group only on paper. Returns keep their original database line identifiers.
function paperLines(items: Coupon['items']) {
  const grouped = new Map<string, Coupon['items'][number]>();
  const sum = (a: string, b: string, digits: number) => {
    const units = (s: string) => {
      const [whole, fraction = ''] = s.split('.');
      return BigInt(whole + fraction.padEnd(digits, '0'));
    };
    const raw = (units(a) + units(b)).toString().padStart(digits + 1, '0');
    return raw.slice(0, -digits) + '.' + raw.slice(-digits);
  };
  for (const item of items) {
    const key = JSON.stringify([item.itemId, item.categoryId, item.name, item.unit, item.unitPrice, item.tax, item.discountPercent]);
    const row = grouped.get(key);
    if (!row) grouped.set(key, { ...item });
    else {
      row.quantity = sum(row.quantity, item.quantity, 3);
      row.total = sum(row.total, item.total, 2);
      row.discount = sum(row.discount, item.discount, 2);
    }
  }
  return [...grouped.values()];
}

export function Receipt({ dining }: { dining?: { id: string; token: string; back: () => void } }) {
  const language = usePosLanguage();
  const { selector, lang, t, statuses } = language;
  const { businessId, couponId: routeId } = useParams<{ businessId: string; couponId: string }>();
  const printers=usePrinters('/businesses/'+businessId+'/dining','cash');
  const couponId = dining?.id ?? routeId;
  const token = dining?.token;
  const endpoint = `/businesses/${businessId}/${dining ? 'dining' : 'fiscal'}/coupons/${couponId}`;
  const search = useSearchParams();
  const isNew = !dining && search.get('new') === '1';
  const business = useBusiness();
  const can = (p: string) => !dining && (business?.access?.permissions.includes(p) ?? false);
  const [c, setC] = useState<Coupon>();
  const [qr, setQr] = useState<string>();
  const [width, setWidth] = usePaperWidth();
  const [printError,setPrintError]=useState('');
  const [printing, setPrinting] = useState(false);
  const [original, setOriginal] = useState(false);
  const [logoReady, setLogoReady] = useState(false);
  const [error, setError] = useState<string>();
  const [returning, setReturning] = useState(!dining && search.get('return') === '1');

  const load = useCallback(
    () => api<Coupon>(endpoint, { headers: token ? { 'x-dining': token } : undefined }).then(setC, (e) => setError(e.message)),
    [endpoint, token],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    let active = true;
    if (c) receiptQr(c.qrCode)
      .then(src => { if (active) setQr(src); }, () => { if (active) setError('Kodi QR nuk u krijua.'); });
    return () => { active = false; };
  }, [c]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!c) return <p className="text-sm text-slate-500">{t('Duke ngarkuar…', 'Učitavanje…')}</p>;
  const issuer = c.receiptHeader ?? business;
  const device = c.receiptHeader ?? c.device;
  const sign = c.type !== 'sale' ? '−' : '';
  const returnable = c.type === 'sale' && !c.cancelledBy && c.status !== 'rejected'
    && c.items.some((i) => Number(i.quantity) > Number(i.returnedQuantity ?? 0));

  return (
    <div className="space-y-4">
      {dining && printers.settings}
      <VirtualPrinter key={endpoint} environment={c.environment} sources={[{
        station:'cash',lines:[],width,capture:couponCanvas,disabled:printing||!qr||!logoReady||c.status==='rejected'
      }]}/>
      {printError && <p className="text-red-700 print:hidden" role="alert">{printError}</p>}
      <div lang={lang} className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        {selector}
        {dining ? <button className="btn-secondary" onClick={dining.back}>← Tavolinat</button> : can('fiscal.read')
          ? <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/fiscal?tab=coupons&date=${c.date}`}>{t('← Kuponët', '← Računi')}</Link>
          : <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/fiscal?tab=pos`}>{t('← Arka fiskale', '← Fiskalna kasa')}</Link>}
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-sm ${STATUS_CLASS[c.status]}`}>
            ATK: {statuses[c.status]}{c.transactionNo && ` · #${c.transactionNo}`}
          </span>
          {isNew && <Link className="btn-secondary" href={`/b/${businessId}/fiscal?tab=pos`}>{t('Kupon i ri', 'Novi račun')}</Link>}
          {returnable && can('fiscal.return') && !returning && <button className="btn-secondary" onClick={() => setReturning(true)}>{t('Kthim artikujsh', 'Povraćaj artikala')}</button>}
          <label className="text-sm">{t('Letra', 'Papir')}
            <select className="ml-2 rounded border p-2" value={width} onChange={e => setWidth(Number(e.target.value))}>
              {widths.map(mm => <option key={mm} value={mm}>{mm} mm</option>)}
            </select>
          </label>
          <button className="btn" disabled={printing || !qr || !logoReady || c.status === 'rejected'} onClick={async () => {
            setPrintError(''); setPrinting(true);
            try {
              const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.sef-paper img'));
              await Promise.all(imgs.map(img => img.decode()));
              const printer=dining && printers.routes.cash.printer;
              const send=printer ? await preparePrinter(printer) : null;
              const result = await api<{ kind: 'original' | 'copy' }>(`${endpoint}/prints`, { headers: token ? { 'x-dining': token } : undefined, method: 'POST' });
              flushSync(() => {
                setC({ ...c, printed: true });
                setOriginal(result.kind === 'original');
              });
              if(send) await send(await couponCanvas(),width,'Kupon '+c.couponNo);
              else window.print();
            } catch (e) { setPrintError('Kontrollo printerin para riprovimit. '+String(e)); }
            finally {
              setOriginal(false);
              setPrinting(false);
            }
          }}>{c.printed ? t('Printo kopjen', 'Štampaj kopiju') : t('Printo', 'Štampaj')}</button>
        </div>
      </div>
      {c.status !== 'sent' && c.lastError && (
        <p className={`rounded-md p-3 text-sm print:hidden ${c.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-900'}`}>
          {c.status === 'pending' ? t('Kuponi u nënshkrua dhe u regjistrua, por ende nuk është pranuar nga ATK; ridërgohet automatikisht. ', 'Račun je potpisan i evidentiran. ATK ga još nije prihvatila. Slanje se automatski ponavlja. ') : t('ATK e refuzoi kuponin. ', 'ATK je odbila račun. ')}
          {c.lastError}
        </p>
      )}

      {returnable && returning && can('fiscal.return') && (
        <ReturnForm language={language} coupon={c} businessId={businessId} onCancel={() => setReturning(false)} />
      )}

      {(c.reference || c.returns.length > 0 || c.cancelledBy || c.stockDocument) && (
        <ul lang={lang} className="mx-auto max-w-xl space-y-0.5 rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-700 print:hidden">
          {c.reference && (
            <li>
              {c.type === 'return' ? t('Kthim artikujsh nga kuponi i shitjes', 'Povraćaj artikala sa računa') : t('Anulon kuponin e shitjes', 'Poništava račun')}{' '}
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.reference.id}`}>{t('nr.', 'br.')} {c.reference.couponNo}</Link> ({c.reference.date}, {eur(c.reference.total)} €)
            </li>
          )}
          {c.cancelledBy && (
            <li>{t('Anuluar me kuponin', 'Poništeno računom')} <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.cancelledBy.id}`}>{t('nr.', 'br.')} {c.cancelledBy.couponNo}</Link></li>
          )}
          {c.returns.length > 0 && (
            <li>
              {t('Kthime:', 'Povraćaji:')}{' '}
              {c.returns.map((r, k) => (
                <span key={r.id}>
                  {k > 0 && ', '}
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${r.id}`}>{t('nr.', 'br.')} {r.couponNo}</Link> ({r.date}, −{eur(r.total)} €)
                </span>
              ))}
              {' '}· {t('gjithsej −', 'ukupno −')}{eur(c.returnedTotal)} €
            </li>
          )}
          {c.stockDocument && can('inventory.read') && (
            <li>
              {t('Magazina:', 'Magacin:')}{' '}
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/inventory/${c.stockDocument.id}`}>{c.stockDocument.number}</Link>
              {c.stockDocument.status === 'cancelled' && t(' (anuluar)', ' (poništeno)')}
            </li>
          )}
        </ul>
      )}

      {!c.receiptHeader && <p className="text-center text-sm print:hidden">{t('Kupon i vjetër. Të dhënat e lëshuesit merren nga profili aktual.', 'Stari račun. Podaci izdavaoca preuzeti su iz trenutnog profila.')}</p>}
      <style>{`
        .sef-paper { width: ${width}mm; max-width: 100%; padding: 4mm; overflow-wrap: anywhere; font-size: ${width === 58 ? 10 : 12}px; }
        .sef-paper .sef-line, .sef-paper footer, .sef-paper tr { break-inside: avoid; }
        .sef-paper table { font-size: ${width === 58 ? 9 : 11}px; table-layout: fixed; }
        .sef-paper span { min-width: 0; }
        @media print {
          @page { margin: 0; }
          .sef-paper { width: ${width}mm; max-width: 100%; padding: 3mm; margin: 0; }
          .sef-paper img { print-color-adjust: exact; }
        }
      `}</style>
      <article className="receipt sef-paper mx-auto bg-white font-mono leading-snug text-black shadow print:shadow-none">
        <div className="text-center font-bold">
          {original ? 'ORIGJINAL' : <span className={c.printed ? '' : 'hidden print:inline'}>KOPJE E KUPONIT</span>}
          {c.issuedOffline && <div>OFFLINE</div>}
          {c.status === 'rejected' && <div>REFUZUAR NGA ATK</div>}
        </div>
        {c.environment === 'simulation' && <p className="mb-2 border border-black py-1 text-center font-bold">SIMULIM · PA VLERË FISKALE</p>}
        {c.environment === 'test' && <p className="mb-2 border border-black py-1 text-center font-bold">TEST · PA VLERË FISKALE</p>}
        <header className="text-center">
          <p className="text-[14px] font-bold">{issuer?.name}</p>
          {issuer?.address && <p>{issuer.address}{issuer.municipality && `, ${issuer.municipality}`}</p>}
          <p>NUI: {issuer?.nui}{issuer?.vatNumber && ` · TVSH: ${issuer.vatNumber}`}</p>
          <p>{device.location} · Dega {device.branchId} · POS {device.posId}</p>
          <p>ID SEF {device.branchId}-{issuer?.nui || '—'}-{device.posId}</p>
        </header>
        <p className="my-2 text-center font-bold">{c.type === 'cancel' ? 'KUPON ANULIMI' : c.type === 'return' ? 'KUPON KTHIMI' : 'KUPON FISKAL'}</p>
        {c.type === 'cancel' && c.reference && <p className="text-center">Anulon kuponin nr. {c.reference.couponNo}</p>}
        {c.cancellationReason && <p className="mb-2">Arsyeja e anulimit · {c.cancellationReason}</p>}
        {c.type === 'return' && c.reference && <p className="text-center">Kthim për kuponin nr. {c.reference.couponNo}</p>}

        <div className="border-t border-dashed border-black pt-1">
          {paperLines(c.items).map((i) => (
            <div key={i.lineNo} className="sef-line py-0.5">
              <div className="flex justify-between gap-2"><span className="break-words">{i.name}</span><span className="shrink-0 max-w-[60%] text-right">{sign}{eur(i.total)} {TAX_LETTER[i.tax]}</span></div>
              <div className="text-[11px]">{qty(i.quantity)} {i.unit} × {fiscalUnitPrice(i.unitPrice)}</div>
              {Number(i.discount) > 0 && <div className="flex justify-between text-[11px]"><span>Zbritje {qty(i.discountPercent)}%</span><span>{c.type === 'sale' ? '−' : ''}{eur(i.discount)}</span></div>}
            </div>
          ))}
        </div>

        {Number(c.totalDiscount) > 0 && (
          <div className="mt-1 border-t border-dashed border-black pt-1">
            <div className="flex justify-between"><span>Nëntotali</span><span>{sign}{eur(Number(c.total) + Number(c.totalDiscount))}</span></div>
            <div className="flex justify-between"><span>Zbritje gjithsej</span><span>{c.type === 'sale' ? '−' : '+'}{eur(c.totalDiscount)}</span></div>
          </div>
        )}
        <div className="mt-1 flex justify-between border-t border-dashed border-black pt-1 text-[15px] font-bold">
          <span>TOTALI €</span><span>{sign}{eur(c.total)}</span>
        </div>
        <div className="mt-1">
          {c.payments.map((p) => <div key={p.kind} className="flex justify-between"><span>{PAYMENT_LABEL[p.kind]}</span><span>{sign}{eur(p.amount)}</span></div>)}
        </div>

        <table className="mt-2 w-full border-t border-dashed border-black text-[11px]">
          <thead><tr><th className="text-left font-normal">TVSH</th><th className="text-right font-normal">Baza</th><th className="text-right font-normal">TVSH</th><th className="text-right font-normal">Gjithsej</th></tr></thead>
          <tbody>
            {c.taxGroups.map((g) => (
              <tr key={g.tax}><td>{g.letter} {g.tax === 'exempt' ? 'përj.' : `${g.tax}%`}</td><td className="text-right">{eur(g.net)}</td><td className="text-right">{eur(g.vat)}</td><td className="text-right">{eur(g.gross)}</td></tr>
            ))}
            <tr className="font-bold"><td>Gjithsej</td><td className="text-right">{eur(c.totalNoTax)}</td><td className="text-right">{eur(c.totalTax)}</td><td className="text-right">{eur(c.total)}</td></tr>
          </tbody>
        </table>

        <div className="mt-2 border-t border-dashed border-black pt-1 text-[11px]">
          <div className="flex justify-between"><span>Kuponi nr.</span><span>{c.couponNo}</span></div>
          <div className="flex justify-between"><span>Kuponi ditor nr.</span><span>{c.dailyNo}</span></div>
          <div className="flex justify-between"><span>Data dhe ora</span><span>{kosovoTime(c.issuedAt)}</span></div>
          <div className="flex justify-between"><span>Arkëtari</span><span className="text-right">{c.operator}<br />ID {c.operatorCode}</span></div>
          <div className="flex justify-between"><span>Nr. i verifikimit</span><span>{c.verificationNo}</span></div>
          {c.transactionNo && <div className="flex justify-between"><span>Nr. ATK</span><span>{c.transactionNo}</span></div>}
        </div>
        <footer className="mt-2 text-center">
          {qr && <img src={qr} alt="Kodi QR i verifikimit" className="mx-auto w-[44mm] max-w-full [image-rendering:pixelated]" />}
          <p className="text-[10px]">Verifikoni kuponin me aplikacionin e ATK-së</p>
          <div className="mt-2 flex items-center justify-center gap-2 font-bold">
            <img src="/rks.svg" alt="Stema e Kosovës" className="w-[9mm] brightness-0" onLoad={() => setLogoReady(true)}
              onError={() => setError('Stema nuk u ngarkua. Rifresko faqen para printimit.')} />
            <span>RKS MF</span>
          </div>
          <p className="font-bold italic">e-kuponi</p>
        </footer>
        {c.environment !== 'production' && <p className="mt-1 text-center text-[10px]">Mjedisi: {ENV_LABEL[c.environment]}</p>}
      </article>
    </div>
  );
}

/** Formulari i kthimit: sasia për çdo rresht (deri sa ka mbetur) dhe si i kthehen paratë blerësit. */
function ReturnForm({ language, coupon: c, businessId, onCancel }: { language: PosLanguage; coupon: Coupon; businessId: string; onCancel: () => void }) {
  const { lang, t, payments } = language;
  const router = useRouter();
  const kinds = [...new Set(c.payments.map((p) => p.kind))];
  const [lines, setLines] = useState<Record<number, string>>({});
  const [refundKind, setRefundKind] = useState<PaymentKind>(kinds.length === 1 ? kinds[0] : 'cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const left = (i: Coupon['items'][number]) => Math.round((Number(i.quantity) - Number(i.returnedQuantity ?? 0)) * 1000) / 1000;
  const chosen = c.items.filter((i) => Number(lines[i.lineNo] ?? 0) > 0);
  // Vlerësim; shuma e saktë llogaritet nga serveri (kthimi i fundit merr vlerën e mbetur të rreshtit)
  const total = chosen.reduce((s, i) => {
    const q = Number(lines[i.lineNo]);
    if (q >= left(i)) return s + Number(i.total) - Number(i.returnedTotal ?? 0);
    const gross = Math.round(q * Number(i.unitPrice) * 100) / 100;
    return s + gross - Math.round(gross * Number(i.discountPercent)) / 100;
  }, 0);

  async function submit() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<Coupon>(`/businesses/${businessId}/fiscal/coupons/${c.id}/return`, {
        method: 'POST', json: { items: chosen.map((i) => ({ lineNo: i.lineNo, quantity: lines[i.lineNo].replace(',', '.') })), refundKind },
      });
      router.push(`/b/${businessId}/fiscal/${r.id}?new=1`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div lang={lang} className="card mx-auto max-w-3xl space-y-3 border-amber-300 bg-amber-50 print:hidden">
      <div>
        <h2 className="font-semibold">{t('Kthim artikujsh', 'Povraćaj artikala')} {t('nga kuponi nr.', 'sa računa br.')} {c.couponNo}</h2>
        <p className="text-sm text-amber-900">
          {t('Lëshohet kupon kthimi te ATK me referencë këtë kupon. TVSH dhe të hyrat ulen sot, paratë i kthehen blerësit dhe artikujt e stokut hyjnë në magazinë me koston me të cilën dolën.',
            'Izdaje se račun za povraćaj u ATK sa pozivom na ovaj račun. PDV i prihodi se umanjuju danas, novac se vraća kupcu, a roba se vraća u magacin po ceni po kojoj je izašla.')}
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <div className="overflow-x-auto">
        <table className="table bg-white">
          <thead>
            <tr><th className="w-10">#</th><th>{t('Artikulli', 'Artikal')}</th><th className="w-24 num">{t('Shitur', 'Prodato')}</th><th className="w-24 num">{t('Kthyer', 'Vraćeno')}</th><th className="w-28 num">{t('Çmimi', 'Cena')}</th><th className="w-40">{t('Kthen tani', 'Vraća se sada')}</th></tr>
          </thead>
          <tbody>
            {c.items.map((i) => (
              <tr key={i.lineNo} className={left(i) <= 0 ? 'text-slate-400' : ''}>
                <td className="tabular-nums">{i.lineNo}</td>
                <td>{i.name}</td>
                <td className="num">{qty(i.quantity)} {i.unit}</td>
                <td className="num">{Number(i.returnedQuantity ?? 0) ? qty(i.returnedQuantity!) : ''}</td>
                <td className="num">{fiscalUnitPrice(i.unitPrice)}{Number(i.discountPercent) > 0 && <div className="text-xs text-slate-500">−{qty(i.discountPercent)}%</div>}</td>
                <td>
                  {left(i) > 0 && (
                    <div className="flex items-center gap-1">
                      <input aria-label={`${t('Sasia për kthim', 'Količina za povraćaj')}: ${i.name}`} className="input w-20 py-1 text-right" inputMode="decimal" placeholder="0"
                        value={lines[i.lineNo] ?? ''} onChange={(e) => setLines((l) => ({ ...l, [i.lineNo]: e.target.value }))} />
                      <button type="button" className="whitespace-nowrap text-xs text-blue-700 hover:underline" onClick={() => setLines((l) => ({ ...l, [i.lineNo]: String(left(i)) }))}>
                        {t('të gjitha', 'sve')}
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-56">
          <label className="label" htmlFor="refund">{t('Paratë kthehen me', 'Način povraćaja novca')}</label>
          <select id="refund" className="input" value={refundKind} onChange={(e) => setRefundKind(e.target.value as PaymentKind)}>
            {(Object.keys(payments) as PaymentKind[]).map((k) => <option key={k} value={k}>{payments[k]}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm">{t('Për t’u kthyer', 'Za povraćaj')}: <span className="text-lg font-semibold tabular-nums">{eur(total)} €</span></span>
          <button className="btn-secondary" onClick={onCancel}>{t('Mbyll', 'Zatvori')}</button>
          <button className="btn bg-amber-700 hover:bg-amber-800" disabled={busy || !chosen.length} onClick={submit}>{t('Lësho kuponin e kthimit', 'Izdaj račun za povraćaj')}</button>
        </div>
      </div>
    </div>
  );
}
