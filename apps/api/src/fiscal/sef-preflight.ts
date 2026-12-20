import { z } from 'zod';
import { Pkcs10CertificateRequest } from '@peculiar/x509';
import {
  buildCoupons, CitizenCouponMsg, COUPON_TYPE, createCsr, newKeyPair, PosCouponMsg,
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
export function sampleCoupon(p: DeveloperProfile, index: number, offset: bigint) {
    const [type, number, reference, kind] = scenarios[index];
    const couponId = number + offset;
    const referenceNo = reference ? reference + offset : 0n;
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

// No ATK client, persistent POS key, scheduler, database or accounting access here.
export async function preflight(p: DeveloperProfile) {
  const keys = newKeyPair();
  const csr = await createCsr(keys.privateKeyPem, keys.publicKeyPem, {
    nui: p.personalNumber, businessName: p.fullName, branchId: String(p.branchId), posId: String(p.posId),
  });
  const steps = scenarios.map((_, index) => {
    const input = sampleCoupon(p, index, 0n);
    const { type, couponId, referenceNo } = input;
    const kind = input.payments[0].kind;
    const amount = input.payments[0].amountCents;
    const cash = kind === 'cash';
    const built = buildCoupons(input);
    const signatures = [built.posBase64, built.citizenBase64].every(data =>
      verifyBase64(data, signBase64(data, keys.privateKeyPem), keys.publicKeyPem));
    const decode = (model: typeof PosCouponMsg, data: string) =>
      model.toObject(model.decode(Buffer.from(data, 'base64')), { longs: String, defaults: true });
    const pos = decode(PosCouponMsg, built.posBase64);
    const citizen = decode(CitizenCouponMsg, built.citizenBase64);
    const payload = [pos, citizen].every(c => c.BusinessId === input.businessId.toString() &&
      c.CouponId === String(couponId) && c.Type === COUPON_TYPE[type] && c.Total === String(amount) &&
      c.BranchId === String(p.branchId) && c.PosId === String(p.posId) && c.VerificationNo === input.verificationNo &&
      BigInt(c.TotalTax) + BigInt(c.TotalNoTax) === amount) &&
      pos.ApplicationId === String(input.applicationId) && pos.ReferenceNo === String(referenceNo) &&
      pos.TotalDiscount === (cash ? '10' : '0') && pos.Payments[0]?.Amount === String(amount);
    return { type, kind, payload, signatures };
  });
  return { mode: 'local', csr: await new Pkcs10CertificateRequest(csr).verify(), steps };
}
