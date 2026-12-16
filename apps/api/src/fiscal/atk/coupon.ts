/**
 * Nga fatura e shitjes te kuponi fiskal i ATK-së (PosCoupon + CitizenCoupon).
 *
 * Njësitë sipas dokumentacionit zyrtar:
 * - çmimi dhe totali i artikullit: numër i plotë në 0.0001 € (1.00 € = 10000);
 * - totalet e kuponit, TVSH-ja, grupet e tatimit, pagesat dhe zbritja: në cent (1.00 € = 100).
 * Çmimet e artikujve janë me TVSH; `TotalForTax` i grupit është baza pa TVSH (si te shembulli zyrtar).
 */
import Decimal from 'decimal.js';
import { CouponType, PaymentType, type CitizenCoupon, type CouponItem, type PosCoupon, type TaxGroup, type TaxLetter } from './protobuf';

export type CouponLine = {
  description: string;
  unit: string;
  /** Kategoria sipas listës së ATK-së; mungon → kategoria e pajisjes */
  itemCategory?: string | null;
  quantity: string;
  /** Çmimi pa TVSH për njësi */
  unitPrice: string;
  discountPct: string;
  vatRate: string;
  net: string;
  vat: string;
  gross: string;
};

export type CouponSource = {
  lines: CouponLine[];
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  vatRegistered: boolean;
  paymentMethod: PaymentMethod;
};

export type PaymentMethod = 'cash' | 'card' | 'voucher' | 'cheque' | 'other';

export type CouponDevice = {
  businessId: string;
  branchId: string;
  posId: string;
  applicationId: string;
  location: string;
  itemType: string;
};

export type CouponMeta = {
  couponId: bigint;
  type: CouponType;
  referenceNo: bigint;
  verificationNo: string;
  time: Date;
  operator: string;
};

const PAYMENT: Record<PaymentMethod, PaymentType> = {
  cash: PaymentType.Cash,
  card: PaymentType.CreditCard,
  voucher: PaymentType.Voucher,
  cheque: PaymentType.Cheque,
  other: PaymentType.Other,
};

/** Biznesi pa TVSH shet "të liruar" (A); përndryshe 18% → E, 8% → D, 0% → C. */
export function taxLetter(vatRate: string, vatRegistered: boolean): TaxLetter {
  if (!vatRegistered) return 'A';
  switch (Number(vatRate)) {
    case 18:
      return 'E';
    case 8:
      return 'D';
    case 0:
      return 'C';
    default:
      throw new Error(`Norma e TVSH-së ${vatRate}% nuk ka shkronjë në ATK`);
  }
}

const cents = (v: Decimal.Value) => BigInt(new Decimal(v).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));
const tenThousandths = (v: Decimal.Value) => BigInt(new Decimal(v).times(10000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));

export function buildCoupons(src: CouponSource, device: CouponDevice, meta: CouponMeta): { pos: PosCoupon; citizen: CitizenCoupon } {
  const groups = new Map<TaxLetter, { net: Decimal; vat: Decimal }>();
  let discount = new Decimal(0);
  const items: CouponItem[] = src.lines.map((l) => {
    const letter = taxLetter(l.vatRate, src.vatRegistered);
    const g = groups.get(letter) ?? { net: new Decimal(0), vat: new Decimal(0) };
    groups.set(letter, { net: g.net.plus(l.net), vat: g.vat.plus(l.vat) });
    // Çmimi me TVSH para zbritjes; totali i rreshtit është pas zbritjes.
    const grossUnit = new Decimal(l.unitPrice).times(new Decimal(100).plus(src.vatRegistered ? l.vatRate : 0)).div(100);
    const beforeDiscount = grossUnit.times(l.quantity).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    // Vetëm zbritja e vërtetë; jo diferencat e rrumbullakimit.
    if (Number(l.discountPct) > 0) discount = discount.plus(Decimal.max(0, beforeDiscount.minus(l.gross)));
    return {
      Name: l.description.slice(0, 200),
      Price: tenThousandths(grossUnit),
      Unit: l.unit,
      Quantity: Number(l.quantity),
      Total: tenThousandths(l.gross),
      TaxRate: letter,
      Type: l.itemCategory || device.itemType,
    };
  });
  const taxGroups: TaxGroup[] = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([TaxRate, g]) => ({ TaxRate, TotalForTax: cents(g.net), TotalTax: cents(g.vat) }));

  const total = cents(src.grossTotal);
  const totalTax = cents(src.vatTotal);
  const totalNoTax = cents(src.netTotal);
  if (total !== totalTax + totalNoTax) throw new Error('Totali i kuponit nuk përputhet me bazën dhe TVSH-në');

  const common = {
    BusinessId: BigInt(device.businessId),
    CouponId: meta.couponId,
    BranchId: BigInt(device.branchId),
    PosId: BigInt(device.posId),
    VerificationNo: meta.verificationNo,
    Type: meta.type,
    Time: BigInt(Math.floor(meta.time.getTime() / 1000)),
    Total: total,
    TaxGroups: taxGroups,
    TotalTax: totalTax,
    TotalNoTax: totalNoTax,
  };
  return {
    pos: {
      ...common,
      Location: device.location,
      OperatorId: meta.operator.slice(0, 100),
      ApplicationId: BigInt(device.applicationId),
      Items: items,
      Payments: [{ Type: PAYMENT[src.paymentMethod], Amount: total }],
      ReferenceNo: meta.referenceNo,
      TotalDiscount: cents(discount),
    },
    citizen: common,
  };
}
