/**
 * Raporti i kontrollit të SEF-it (ditor ose për periudhë), i ndërtuar vetëm nga kuponët e nënshkruar.
 *
 * Shumat merren nga përmbajtja e nënshkruar e kuponit (PosCoupon), jo nga faturat, që raporti të
 * tregojë saktë atë që i është dërguar ATK-së. Raporti kontrollon edhe integritetin: nënshkrimin e
 * çdo kuponi me çelësin publik të pajisjes dhe vazhdimësinë e numrave të kuponëve.
 */
import { verifyBase64Payload } from './atk/crypto';
import { CouponType, decodePosCoupon, PaymentType } from './atk/protobuf';

export const REPORT_TIME_ZONE = 'Europe/Belgrade';

export type ReportCouponRow = {
  transactionNo?: string | null;
  couponNo: number;
  type: 'sale' | 'cancel' | 'return';
  status: 'pending' | 'sent' | 'rejected';
  env: string;
  issuedAt: Date;
  details: string;
  signature: string;
  publicKey?: string;
};

type Totals = { count: number; total: number; tax: number; noTax: number };
const zero = (): Totals => ({ count: 0, total: 0, tax: 0, noTax: 0 });

export type ControlReport = {
  transactions: {number:string;transaction:string|null;cents:string;status:string}[];
  from: string;
  to: string;
  timeZone: string;
  generatedAt: string;
  coupons: { count: number; firstNo: number | null; lastNo: number | null };
  byType: Record<'sale' | 'return' | 'cancel', Totals>;
  /** Shitjet minus kthimet dhe anulimet, në euro */
  net: { total: number; tax: number; noTax: number };
  /** Sipas shkronjës së normës: A pa TVSH, C 0%, D 8%, E 18% (neto: shitje − kthime − anulime) */
  byTaxRate: { letter: string; base: number; tax: number }[];
  byPayment: { type: string; amount: number }[];
  byStatus: Record<'sent' | 'pending' | 'rejected', number>;
  days: { date: string; sales: number; returns: number; cancels: number; net: number; count: number }[];
  integrity: { checked: number; invalidSignatures: number[]; gaps: number[]; ok: boolean };
};

export const PAYMENT_LABEL: Record<number, string> = {
  [PaymentType.Cash]: 'Para në dorë',
  [PaymentType.CreditCard]: 'Kartelë',
  [PaymentType.Voucher]: 'Kupon/vauçer',
  [PaymentType.Cheque]: 'Çek',
  [PaymentType.CryptoCurrency]: 'Kriptovalutë',
  [PaymentType.Other]: 'Tjetër',
};

/** Data kalendarike (YYYY-MM-DD) në zonën kohore të Kosovës. */
export function localDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

const cents = (v: bigint) => Number(v) / 100;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * @param rows kuponët e periudhës, të renditur sipas numrit
 * @param allNumbers të gjithë numrat e kuponëve të biznesit deri te i fundit i periudhës (për boshllëqet)
 * @param publicKeyPem çelësi publik i pajisjes (null → nënshkrimet nuk kontrollohen)
 */
export function buildControlReport(
  rows: ReportCouponRow[],
  opts: { from: string; to: string; allNumbers: number[]; publicKeyPem: string | null },
): ControlReport {
  const transactions:ControlReport["transactions"]=[];
  const byType = { sale: zero(), return: zero(), cancel: zero() };
  const rates = new Map<string, { base: number; tax: number }>();
  const payments = new Map<number, number>();
  const byStatus = { sent: 0, pending: 0, rejected: 0 };
  const days = new Map<string, { sales: number; returns: number; cancels: number; count: number }>();
  const invalidSignatures: number[] = [];

  for (const r of rows) {
    const c = decodePosCoupon(Buffer.from(r.details, 'base64'));
    const key = r.publicKey ?? opts.publicKeyPem;
    if (key && !verifyBase64Payload(r.details, r.signature, key)) invalidSignatures.push(r.couponNo);
    byStatus[r.status] += 1;
    // Shitja shton; kthimi dhe anulimi zbresin.
    const sign = c.Type === CouponType.Sale ? 1 : -1;
    if(opts.from===opts.to) transactions.push({number:String(r.couponNo),transaction:r.transactionNo??null,
      cents:(BigInt(sign)*c.Total).toString(),status:r.status});
    const t = byType[r.type];
    t.count += 1;
    t.total += cents(c.Total);
    t.tax += cents(c.TotalTax);
    t.noTax += cents(c.TotalNoTax);
    for (const g of c.TaxGroups) {
      const x = rates.get(g.TaxRate) ?? { base: 0, tax: 0 };
      x.base += sign * cents(g.TotalForTax);
      x.tax += sign * cents(g.TotalTax);
      rates.set(g.TaxRate, x);
    }
    for (const p of c.Payments) payments.set(p.Type, (payments.get(p.Type) ?? 0) + sign * cents(p.Amount));
    const day = localDate(r.issuedAt);
    const d = days.get(day) ?? { sales: 0, returns: 0, cancels: 0, count: 0 };
    d.count += 1;
    if (r.type === 'sale') d.sales += cents(c.Total);
    else if (r.type === 'return') d.returns += cents(c.Total);
    else d.cancels += cents(c.Total);
    days.set(day, d);
  }

  const gaps: number[] = [];
  const have = new Set(opts.allNumbers);
  const max = opts.allNumbers.length ? opts.allNumbers.reduce((a,b) => Math.max(a,b), 0) : 0;
  for (let n = 1; n <= max; n++) if (!have.has(n)) gaps.push(n);

  const net = {
    total: round2(byType.sale.total - byType.return.total - byType.cancel.total),
    tax: round2(byType.sale.tax - byType.return.tax - byType.cancel.tax),
    noTax: round2(byType.sale.noTax - byType.return.noTax - byType.cancel.noTax),
  };
  for (const t of Object.values(byType)) {
    t.total = round2(t.total);
    t.tax = round2(t.tax);
    t.noTax = round2(t.noTax);
  }

  return {
    transactions,
    from: opts.from,
    to: opts.to,
    timeZone: REPORT_TIME_ZONE,
    generatedAt: new Date().toISOString(),
    coupons: { count: rows.length, firstNo: rows[0]?.couponNo ?? null, lastNo: rows.at(-1)?.couponNo ?? null },
    byType,
    net,
    byTaxRate: [...rates.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([letter, v]) => ({ letter, base: round2(v.base), tax: round2(v.tax) })),
    byPayment: [...payments.entries()].sort(([a], [b]) => a - b).map(([type, amount]) => ({ type: PAYMENT_LABEL[type] ?? String(type), amount: round2(amount) })),
    byStatus,
    days: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({
      date, count: d.count, sales: round2(d.sales), returns: round2(d.returns), cancels: round2(d.cancels), net: round2(d.sales - d.returns - d.cancels),
    })),
    integrity: { checked: rows.filter(r => r.publicKey || opts.publicKeyPem).length, invalidSignatures, gaps, ok: invalidSignatures.length === 0 && gaps.length === 0 },
  };
}

/** CSV (ndarës ";", për Excel në gjuhën shqipe) me përmbledhjen dhe ditët. */
export function controlReportCsv(r: ControlReport, businessName: string): string {
  const n = (v: number) => v.toFixed(2).replace('.', ',');
  const lines: string[][] = [
    ['Raporti i kontrollit SEF', businessName],
    ['Periudha', `${r.from} – ${r.to}`],
    ['Kuponë', String(r.coupons.count), 'Nga nr.', String(r.coupons.firstNo ?? ''), 'Deri nr.', String(r.coupons.lastNo ?? '')],
    [],
    ['Lloji', 'Numri', 'Totali', 'TVSH', 'Pa TVSH'],
    ['Shitje', String(r.byType.sale.count), n(r.byType.sale.total), n(r.byType.sale.tax), n(r.byType.sale.noTax)],
    ['Kthime', String(r.byType.return.count), n(r.byType.return.total), n(r.byType.return.tax), n(r.byType.return.noTax)],
    ['Anulime', String(r.byType.cancel.count), n(r.byType.cancel.total), n(r.byType.cancel.tax), n(r.byType.cancel.noTax)],
    ['Neto', '', n(r.net.total), n(r.net.tax), n(r.net.noTax)],
    [],
    ['Norma', 'Baza', 'TVSH'],
    ...r.byTaxRate.map((t) => [t.letter, n(t.base), n(t.tax)]),
    [],
    ['Pagesa', 'Shuma'],
    ...r.byPayment.map((p) => [p.type, n(p.amount)]),
    [],
    ['Data', 'Kuponë', 'Shitje', 'Kthime', 'Anulime', 'Neto'],
    ...r.days.map((d) => [d.date, String(d.count), n(d.sales), n(d.returns), n(d.cancels), n(d.net)]),
    [],
    ['Integriteti', r.integrity.ok ? 'OK' : 'GABIM', 'Nënshkrime të pavlefshme', r.integrity.invalidSignatures.join(' '), 'Numra që mungojnë', r.integrity.gaps.join(' ')],
  ];
  const esc = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '﻿' + lines.map((l) => l.map(esc).join(';')).join('\r\n') + '\r\n';
}
