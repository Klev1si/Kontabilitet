'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ENV_LABEL, PAYMENT_LABEL, STATUS_CLASS, STATUS_LABEL, TAX_LETTER, kosovoTime, type Coupon } from '@/lib/fiscal';

const qty = (v: string) => String(Number(v)).replace('.', ',');

function Receipt() {
  const { businessId, couponId } = useParams<{ businessId: string; couponId: string }>();
  const isNew = useSearchParams().get('new') === '1';
  const business = useBusiness();
  const [c, setC] = useState<Coupon>();
  const [qr, setQr] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Coupon>(`/businesses/${businessId}/fiscal/coupons/${couponId}`).then(setC, (e) => setError(e.message));
  }, [businessId, couponId]);
  useEffect(() => {
    if (c) QRCode.toDataURL(c.qrCode, { errorCorrectionLevel: 'M', margin: 1, width: 360 }).then(setQr, () => undefined);
  }, [c]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!c) return <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const sign = c.type === 'cancel' ? '−' : '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/fiscal?tab=coupons&date=${c.date}`}>← Kuponët</Link>
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-sm ${STATUS_CLASS[c.status]}`}>
            ATK: {STATUS_LABEL[c.status]}{c.transactionNo && ` · #${c.transactionNo}`}
          </span>
          {isNew && <Link className="btn-secondary" href={`/b/${businessId}/fiscal?tab=pos`}>Kupon i ri</Link>}
          <button className="btn" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      {c.status !== 'sent' && c.lastError && (
        <p className={`rounded-md p-3 text-sm print:hidden ${c.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-900'}`}>
          {c.status === 'pending' ? 'Kuponi u nënshkrua dhe u regjistrua, por ende nuk është pranuar nga ATK; ridërgohet automatikisht. ' : 'ATK e refuzoi kuponin. '}
          {c.lastError}
        </p>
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
        <p className="my-2 text-center font-bold">{c.type === 'cancel' ? 'KUPON ANULIMI' : 'KUPON FISKAL'}</p>
        {c.type === 'cancel' && c.related && <p className="text-center">Anulon kuponin nr. {c.related.couponNo}</p>}

        <div className="border-t border-dashed border-black pt-1">
          {c.items.map((i) => (
            <div key={i.lineNo} className="py-0.5">
              <div className="flex justify-between gap-2"><span className="break-words">{i.name}</span><span className="whitespace-nowrap">{sign}{eur(i.total)} {TAX_LETTER[i.tax]}</span></div>
              <div className="text-[11px]">{qty(i.quantity)} {i.unit} × {eur(i.unitPrice)}</div>
            </div>
          ))}
        </div>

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

export default function ReceiptPage() {
  return (
    <Suspense>
      <Receipt />
    </Suspense>
  );
}
