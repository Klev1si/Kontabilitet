'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { COUPON_TYPE, eur, PAYMENT_METHOD, qty, type Business, type FiscalCoupon, type Invoice } from '@/lib/api';

const letter = (rate: string, vatRegistered: boolean) => (!vatRegistered ? 'A' : ({ 18: 'E', 8: 'D', 0: 'C' } as Record<number, string>)[Number(rate)] ?? '?');
const LETTER_LABEL: Record<string, string> = { A: 'A (e liruar)', C: 'C 0%', D: 'D 8%', E: 'E 18%' };

/** Kuponi fiskal për printim (letër 80 mm ose PDF), me kodin QR të nënshkruar. */
export function FiscalReceipt({ coupon, invoice, business, copy = false }: { coupon: FiscalCoupon; invoice: Invoice; business: Business | undefined; copy?: boolean }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(coupon.qrCode, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 }).then(setSvg, () => setSvg(''));
  }, [coupon.qrCode]);

  const vatRegistered = business?.vatRegistered ?? true;
  const groups = new Map<string, { net: number; vat: number }>();
  for (const l of invoice.lines) {
    const k = letter(l.vatRate, vatRegistered);
    const g = groups.get(k) ?? { net: 0, vat: 0 };
    groups.set(k, { net: g.net + Number(l.net), vat: g.vat + Number(l.vat) });
  }
  const issued = new Date(coupon.issuedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const when = `${pad(issued.getDate())}.${pad(issued.getMonth() + 1)}.${issued.getFullYear()} ${pad(issued.getHours())}:${pad(issued.getMinutes())}:${pad(issued.getSeconds())}`;

  return (
    <div className="mx-auto w-[80mm] bg-white p-3 font-mono text-[11px] leading-tight text-black">
      <div className="text-center">
        <p className="text-sm font-bold">{business?.name}</p>
        {business?.address && <p>{[business.address, business.municipality].filter(Boolean).join(', ')}</p>}
        {business?.nui && <p>NUI: {business.nui}</p>}
        {business?.fiscalNumber && <p>Nr. fiskal: {business.fiscalNumber}</p>}
        {business?.vatNumber && <p>Nr. TVSH: {business.vatNumber}</p>}
        <p className="mt-1 font-bold">KUPON FISKAL · {COUPON_TYPE[coupon.type].toUpperCase()}</p>
        {copy && <p className="my-1 border border-black py-0.5 text-sm font-bold">KOPJE E KUPONIT</p>}
        {coupon.env === 'test' && <p className="font-bold">*** TEST – PA VLERË FISKALE ***</p>}
      </div>
      <p className="mt-1">Nr. kuponit: {coupon.couponNo} · Fatura: {invoice.number}</p>
      {coupon.referenceCouponNo && <p>Referenca: kuponi nr. {coupon.referenceCouponNo}</p>}
      {coupon.reason && <p>Arsyeja: {coupon.reason}</p>}
      <p>Data: {when}</p>
      <hr className="my-1 border-dashed border-black" />
      {invoice.lines.map((l) => {
        const grossUnit = Number(l.unitPrice) * (1 + (vatRegistered ? Number(l.vatRate) : 0) / 100);
        return (
          <div key={l.id}>
            <p>{l.description}</p>
            <p className="flex justify-between">
              <span>{qty(l.quantity)} {l.unit} × {grossUnit.toFixed(4).replace(/0{1,2}$/, '')}{Number(l.discountPct) ? ` −${Number(l.discountPct)}%` : ''}</span>
              <span>{eur(l.gross)} {letter(l.vatRate, vatRegistered)}</span>
            </p>
          </div>
        );
      })}
      <hr className="my-1 border-dashed border-black" />
      <p className="flex justify-between text-sm font-bold"><span>TOTALI</span><span>{eur(invoice.grossTotal)} €</span></p>
      {[...groups.entries()].sort().map(([k, g]) => (
        <p key={k} className="flex justify-between"><span>{LETTER_LABEL[k] ?? k} baza {eur(g.net)}</span><span>TVSH {eur(g.vat)}</span></p>
      ))}
      <p className="flex justify-between"><span>Pa TVSH</span><span>{eur(invoice.netTotal)}</span></p>
      <p className="flex justify-between"><span>TVSH gjithsej</span><span>{eur(invoice.vatTotal)}</span></p>
      <p>Pagesa: {PAYMENT_METHOD[invoice.paymentMethod]}</p>
      <hr className="my-1 border-dashed border-black" />
      {svg ? <div className="mx-auto w-40" dangerouslySetInnerHTML={{ __html: svg }} /> : <p className="text-center">(QR)</p>}
      <p className="text-center">Nr. verifikimit: {coupon.verificationNo}</p>
      <p className="text-center">
        {coupon.status === 'sent' ? `Nr. transaksionit ATK: ${coupon.transactionNo}` : 'I PAFISKALIZUAR ENDE (pa lidhje me ATK)'}
      </p>
    </div>
  );
}
