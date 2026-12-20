import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { decodeCitizenCoupon, decodePosCoupon } from './atk/protobuf';
import { Pkcs10CertificateRequest } from '@peculiar/x509';
import {
  buildCoupons, COUPON_TYPE, createCsr, newKeyPair,
  signBase64, verificationNo, verifyBase64, type CouponData,
} from './atk-protocol';

const required = (max: number) => z.string().trim().min(1).max(max);
export const profileSchema = z.strictObject({
  applicant: z.literal('individual'),
  fullName: required(120),
  email: z.email().max(254),
  software: required(100),
  version: required(40),
  personalNumber: z.string().regex(/^\d{10}$/, 'Numri personal duhet të ketë 10 shifra.').refine(v => Number(v) > 0),
  applicationId: z.string().regex(/^\d{1,18}$/, 'Kontrollo ID-në e aplikimit.').refine(
    v => Number(v) > 0 && Number.isSafeInteger(Number(v)), 'ID-ja nuk mund të përcillet saktë nga klienti aktual.'),
  fiscalizationNo: required(40),
  branchId: z.number().int().min(1).max(999999),
  posId: z.number().int().min(1).max(999999),
  location: required(80),
  previousTest: z.iso.date().nullable(),
});
export type DeveloperProfile = z.infer<typeof profileSchema>;

export const scenarios = [
    ['sale', 1n, 0n, 'cash'], ['return', 2n, 1n, 'cash'],
    ['sale', 3n, 0n, 'card'], ['cancel', 4n, 3n, 'card'],
  ] as const;
export function sampleCoupon(p: DeveloperProfile, index: number, couponId: bigint, referenceNo: bigint) {
    const [type, , , kind] = scenarios[index];
    const cash = kind === 'cash';
    const amount = cash ? 190n : 20n;
    const input: CouponData = {
      businessId: BigInt(p.personalNumber), applicationId: BigInt(p.applicationId),
      branchId: BigInt(p.branchId), posId: BigInt(p.posId), location: p.location, operatorId: p.fullName,
      verificationNo: verificationNo(), time: Math.floor(Date.now() / 1000), type, couponId, referenceNo,
      payments: [{ kind, amountCents: amount }],
      items: cash ? [
        { name: 'Provë A', unit: 'copë', quantity: 2, unitPrice4: 5000n, totalCents: 90n, discountCents: 10n, tax: '8', type: 'TT' },
        { name: 'Provë B', unit: 'copë', quantity: 1, unitPrice4: 10000n, totalCents: 100n, tax: '18', type: 'TT' },
      ] : [{ name: 'Provë C', unit: 'copë', quantity: 1, unitPrice4: 2000n, totalCents: 20n, tax: '18', type: 'TT' }],
    };
    return input;
}

// Decode independently of the encoder. These fixed expectations apply ONLY to the
// four personal test scenarios. Price uses 1/10000 EUR, all totals use cents.
export function checkSample(input: CouponData, built: Pick<ReturnType<typeof buildCoupons>, 'posBase64' | 'citizenBase64'>) {
  const cash = input.payments[0].kind === 'cash';
  const common = {
    BusinessId: input.businessId, CouponId: input.couponId, BranchId: input.branchId, PosId: input.posId,
    VerificationNo: input.verificationNo, Type: COUPON_TYPE[input.type], Time: BigInt(input.time),
    Total: cash ? 190n : 20n, TotalTax: cash ? 22n : 3n, TotalNoTax: cash ? 168n : 17n,
    TaxGroups: cash ? [
      { TaxRate: 'D', TotalForTax: 83n, TotalTax: 7n },
      { TaxRate: 'E', TotalForTax: 85n, TotalTax: 15n },
    ] : [{ TaxRate: 'E', TotalForTax: 17n, TotalTax: 3n }],
  };
  const expected = {
    ...common, Location: input.location, OperatorId: input.operatorId, ApplicationId: input.applicationId,
    ReferenceNo: input.referenceNo, TransactionNo: 0n, TotalDiscount: cash ? 10n : 0n,
    Payments: [{ Type: cash ? 1 : 2, Amount: common.Total }],
    Items: cash ? [
      { Name: 'Provë A', Unit: 'copë', Price: 5000n, Quantity: 2, Total: 90n, TaxRate: 'D', Type: 'TT' },
      { Name: 'Provë B', Unit: 'copë', Price: 10000n, Quantity: 1, Total: 100n, TaxRate: 'E', Type: 'TT' },
    ] : [{ Name: 'Provë C', Unit: 'copë', Price: 2000n, Quantity: 1, Total: 20n, TaxRate: 'E', Type: 'TT' }],
  };
  return /^\d{16}$/.test(input.verificationNo) &&
    isDeepStrictEqual(decodePosCoupon(Buffer.from(built.posBase64, 'base64')), expected) &&
    isDeepStrictEqual(decodeCitizenCoupon(Buffer.from(built.citizenBase64, 'base64')), common);
}

// No ATK client, persistent POS key, scheduler, database or accounting access here.
export async function preflight(p: DeveloperProfile) {
  const keys = newKeyPair();
  const csr = await createCsr(keys.privateKeyPem, keys.publicKeyPem, {
    nui: p.personalNumber, businessName: p.fullName, branchId: String(p.branchId), posId: String(p.posId),
  });
  const steps = scenarios.map(([, number, reference], index) => {
    const input = sampleCoupon(p, index, number, reference);
    const { type } = input;
    const kind = input.payments[0].kind;
    const built = buildCoupons(input);
    const signatures = [built.posBase64, built.citizenBase64].every(data =>
      verifyBase64(data, signBase64(data, keys.privateKeyPem), keys.publicKeyPem));
    const payload = checkSample(input, built);
    return { type, kind, payload, signatures };
  });
  return { mode: 'local', csr: await new Pkcs10CertificateRequest(csr).verify(), steps };
}
