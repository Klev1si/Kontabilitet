'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur, fiscalUnitPrice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ENV_LABEL, PAYMENT_LABEL, STATUS_CLASS, STATUS_LABEL, TAX_LETTER, kosovoTime, type Coupon, type PaymentKind } from '@/lib/fiscal';

const qty = (v: string) => String(Number(v)).replace('.', ',');

function Receipt() {
  const { businessId, couponId } = useParams<{ businessId: string; couponId: string }>();
  const search = useSearchParams();
  const isNew = search.get('new') === '1';
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const [c, setC] = useState<Coupon>();
  const [qr, setQr] = useState<string>();
  const [error, setError] = useState<string>();
  const [returning, setReturning] = useState(search.get('return') === '1');

  const load = useCallback(
    () => api<Coupon>(`/businesses/${businessId}/fiscal/coupons/${couponId}`).then(setC, (e) => setError(e.message)),
    [businessId, couponId],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (c) QRCode.toDataURL(c.qrCode, { errorCorrectionLevel: 'M', margin: 1, width: 360 }).then(setQr, () => undefined);
  }, [c]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!c) return <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const sign = c.type !== 'sale' ? '−' : '';
  const returnable = c.type === 'sale' && !c.cancelledBy && c.status !== 'rejected'
    && c.items.some((i) => Number(i.quantity) > Number(i.returnedQuantity ?? 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        {can('fiscal.read')
          ? <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/fiscal?tab=coupons&date=${c.date}`}>← Kuponët</Link>
          : <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/fiscal?tab=pos`}>← Arka fiskale</Link>}
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-sm ${STATUS_CLASS[c.status]}`}>
            ATK: {STATUS_LABEL[c.status]}{c.transactionNo && ` · #${c.transactionNo}`}
          </span>
          {isNew && <Link className="btn-secondary" href={`/b/${businessId}/fiscal?tab=pos`}>Kupon i ri</Link>}
          {returnable && can('fiscal.return') && !returning && <button className="btn-secondary" onClick={() => setReturning(true)}>Kthim artikujsh</button>}
          <button className="btn" onClick={async () => {
            try {
              await api(`/businesses/${businessId}/fiscal/coupons/${couponId}/prints`, { method: 'POST' });
              window.print();
            } catch (e) { setError((e as Error).message); }
          }}>Printo</button>
        </div>
      </div>
      {c.status !== 'sent' && c.lastError && (
        <p className={`rounded-md p-3 text-sm print:hidden ${c.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-900'}`}>
          {c.status === 'pending' ? 'Kuponi u nënshkrua dhe u regjistrua, por ende nuk është pranuar nga ATK; ridërgohet automatikisht. ' : 'ATK e refuzoi kuponin. '}
          {c.lastError}
        </p>
      )}

      {returnable && returning && can('fiscal.return') && (
        <ReturnForm coupon={c} businessId={businessId} onCancel={() => setReturning(false)} />
      )}

      {(c.reference || c.returns.length > 0 || c.cancelledBy || c.stockDocument) && (
        <ul className="mx-auto max-w-xl space-y-0.5 rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-700 print:hidden">
          {c.reference && (
            <li>
              {c.type === 'return' ? 'Kthim artikujsh nga' : 'Anulon'} kuponi i shitjes{' '}
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.reference.id}`}>nr. {c.reference.couponNo}</Link> ({c.reference.date}, {eur(c.reference.total)} €)
            </li>
          )}
          {c.cancelledBy && (
            <li>Anuluar me kuponin <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.cancelledBy.id}`}>nr. {c.cancelledBy.couponNo}</Link></li>
          )}
          {c.returns.length > 0 && (
            <li>
              Kthime:{' '}
              {c.returns.map((r, k) => (
                <span key={r.id}>
                  {k > 0 && ', '}
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${r.id}`}>nr. {r.couponNo}</Link> ({r.date}, −{eur(r.total)} €)
                </span>
              ))}
              {' '}· gjithsej −{eur(c.returnedTotal)} €
            </li>
          )}
          {c.stockDocument && can('inventory.read') && (
            <li>
              Magazina:{' '}
              <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/inventory/${c.stockDocument.id}`}>{c.stockDocument.number}</Link>
              {c.stockDocument.status === 'cancelled' && ' (anuluar)'}
            </li>
          )}
        </ul>
      )}

      <article className="receipt mx-auto w-[80mm] bg-white p-4 font-mono text-[12px] leading-snug text-black shadow print:w-[72mm] print:p-0 print:shadow-none">
        {c.environment === 'simulation' && <p className="mb-2 border border-black py-1 text-center font-bold">SIMULIM · PA VLERË FISKALE</p>}
        {c.environment === 'test' && <p className="mb-2 border border-black py-1 text-center font-bold">TEST · PA VLERË FISKALE</p>}
        <header className="text-center">
          <p className="text-[14px] font-bold">{business?.name}</p>
          {business?.address && <p>{business.address}{business.municipality && `, ${business.municipality}`}</p>}
          <p>NUI: {business?.nui}{business?.vatNumber && ` · TVSH: ${business.vatNumber}`}</p>
          <p>{c.device.location} · Dega {c.device.branchId} · POS {c.device.posId}</p>
        </header>
        <p className="my-2 text-center font-bold">{c.type === 'cancel' ? 'KUPON ANULIMI' : c.type === 'return' ? 'KUPON KTHIMI' : 'KUPON FISKAL'}</p>
        {c.type === 'cancel' && c.reference && <p className="text-center">Anulon kuponin nr. {c.reference.couponNo}</p>}
        {c.type === 'return' && c.reference && <p className="text-center">Kthim për kuponin nr. {c.reference.couponNo}</p>}

        <div className="border-t border-dashed border-black pt-1">
          {c.items.map((i) => (
            <div key={i.lineNo} className="py-0.5">
              <div className="flex justify-between gap-2"><span className="break-words">{i.name}</span><span className="whitespace-nowrap">{sign}{eur(i.total)} {TAX_LETTER[i.tax]}</span></div>
              <div className="text-[11px]">{qty(i.quantity)} {i.unit} × {fiscalUnitPrice(i.unitPrice)}</div>
              {Number(i.discount) > 0 && <div className="flex justify-between text-[11px]"><span>Zbritje {qty(i.discountPercent)}%</span><span>{c.type === 'sale' ? '−' : ''}{eur(i.discount)}</span></div>}
            </div>
          ))}
        </div>

        {Number(c.totalDiscount) > 0 && (
          <div className="mt-1 flex justify-between border-t border-dashed border-black pt-1"><span>Zbritje gjithsej</span><span>{eur(c.totalDiscount)}</span></div>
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
          <div className="flex justify-between"><span>Data dhe ora</span><span>{kosovoTime(c.issuedAt)}</span></div>
          <div className="flex justify-between"><span>Arkëtari</span><span>{c.operator}</span></div>
          <div className="flex justify-between"><span>Nr. i verifikimit</span><span>{c.verificationNo}</span></div>
          {c.transactionNo && <div className="flex justify-between"><span>Nr. ATK</span><span>{c.transactionNo}</span></div>}
        </div>
        {qr && <img src={qr} alt="Kodi QR i verifikimit" className="mx-auto mt-2 w-[44mm]" />}
        <p className="mt-1 text-center text-[11px]">Verifikoni kuponin me aplikacionin e ATK-së</p>
        {c.environment !== 'production' && <p className="mt-1 text-center text-[10px]">Mjedisi: {ENV_LABEL[c.environment]}</p>}
      </article>
    </div>
  );
}

/** Formulari i kthimit: sasia për çdo rresht (deri sa ka mbetur) dhe si i kthehen paratë blerësit. */
function ReturnForm({ coupon: c, businessId, onCancel }: { coupon: Coupon; businessId: string; onCancel: () => void }) {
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
    <div className="card mx-auto max-w-3xl space-y-3 border-amber-300 bg-amber-50 print:hidden">
      <div>
        <h2 className="font-semibold">Kthim artikujsh nga kuponi nr. {c.couponNo}</h2>
        <p className="text-sm text-amber-900">
          Lëshohet kupon kthimi te ATK me referencë këtë kupon. TVSH dhe të hyrat ulen sot, paratë i kthehen blerësit
          dhe artikujt e stokut hyjnë në magazinë me koston me të cilën dolën.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <table className="table bg-white">
        <thead>
          <tr><th className="w-10">#</th><th>Artikulli</th><th className="w-24 num">Shitur</th><th className="w-24 num">Kthyer</th><th className="w-28 num">Çmimi</th><th className="w-40">Kthen tani</th></tr>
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
                    <input aria-label={`Sasia për kthim: ${i.name}`} className="input w-20 py-1 text-right" inputMode="decimal" placeholder="0"
                      value={lines[i.lineNo] ?? ''} onChange={(e) => setLines((l) => ({ ...l, [i.lineNo]: e.target.value }))} />
                    <button type="button" className="whitespace-nowrap text-xs text-blue-700 hover:underline" onClick={() => setLines((l) => ({ ...l, [i.lineNo]: String(left(i)) }))}>
                      të gjitha
                    </button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-56">
          <label className="label" htmlFor="refund">Paratë kthehen me</label>
          <select id="refund" className="input" value={refundKind} onChange={(e) => setRefundKind(e.target.value as PaymentKind)}>
            {(Object.keys(PAYMENT_LABEL) as PaymentKind[]).map((k) => <option key={k} value={k}>{PAYMENT_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm">Për t’u kthyer: <span className="text-lg font-semibold tabular-nums">{eur(total)} €</span></span>
          <button className="btn-secondary" onClick={onCancel}>Mbyll</button>
          <button className="btn bg-amber-700 hover:bg-amber-800" disabled={busy || !chosen.length} onClick={submit}>Lësho kuponin e kthimit</button>
        </div>
      </div>
    </div>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense>
      <Receipt />
    </Suspense>
  );
}
