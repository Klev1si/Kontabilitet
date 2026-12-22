import 'reflect-metadata';
/**
 * Protokolli i fiskalizimit të ATK-së, sipas shembullit zyrtar https://github.com/fiskalizimi/pos-golang (MIT):
 * kuponi serializohet në Protobuf, kodohet në Base64, Base64-ja nënshkruhet me ECDSA P-256 / SHA-256 (ASN.1),
 * dhe dërgohet në POST /pos/coupon si { details, signature }. Kodi QR = Base64 e CitizenCoupon | nënshkrimi.
 *
 * Shumat: çmimi i artikullit në njësi €0.0001, totalet në cent.
 */
import * as x509 from '@peculiar/x509';
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomInt, sign, verify } from 'node:crypto';
import protobuf from 'protobufjs';


/** models.proto nga repo-ja zyrtare, pa ndryshime. */
const MODELS_PROTO = `
syntax = "proto3";
package atk;
enum CouponType { UnknownType = 0; Sale = 1; Cancel = 2; Return = 3; }
enum PaymentType { UnknownPayment = 0; Cash = 1; CreditCard = 2; Voucher = 3; Cheque = 4; CryptoCurrency = 5; Other = 6; }
message CouponItem { string Name = 1; int64 Price = 2; string Unit = 3; float Quantity = 4; int64 Total = 5; string TaxRate = 6; string Type = 7; }
message Payment { PaymentType Type = 1; int64 Amount = 2; }
message TaxGroup { string TaxRate = 1; int64 TotalForTax = 2; int64 TotalTax = 3; }
message PosCoupon {
  uint64 BusinessId = 1; uint64 CouponId = 2; uint64 BranchId = 3; string Location = 4; string OperatorId = 5;
  uint64 PosId = 6; uint64 ApplicationId = 7; string VerificationNo = 8; CouponType Type = 9; int64 Time = 10;
  repeated CouponItem Items = 11; repeated Payment Payments = 12; int64 Total = 13; repeated TaxGroup TaxGroups = 14;
  int64 TotalTax = 15; int64 TotalNoTax = 16; uint64 ReferenceNo = 17; uint64 TransactionNo = 18; int64 TotalDiscount = 19;
}
message CitizenCoupon {
  uint64 BusinessId = 1; uint64 CouponId = 2; uint64 BranchId = 3; uint64 PosId = 4; string VerificationNo = 5;
  CouponType Type = 6; int64 Time = 7; int64 Total = 8; repeated TaxGroup TaxGroups = 9; int64 TotalTax = 10; int64 TotalNoTax = 11;
}`;

const root = protobuf.parse(MODELS_PROTO, { keepCase: true }).root;
export const PosCouponMsg = root.lookupType('atk.PosCoupon');
export const CitizenCouponMsg = root.lookupType('atk.CitizenCoupon');

export const COUPON_TYPE = { sale: 1, cancel: 2, return: 3 } as const;
export const PAYMENT_TYPE = { cash: 1, card: 2, voucher: 3, cheque: 4, crypto: 5, other: 6 } as const;
export type PaymentKind = keyof typeof PAYMENT_TYPE;

/** Shkronjat e normave të TVSH-së: A = i përjashtuar, C = 0%, D = 8%, E = 18%. */
export const TAX_LETTER = { exempt: 'A', '0': 'C', '8': 'D', '18': 'E' } as const;
export type TaxCode = keyof typeof TAX_LETTER;
export const TAX_RATE: Record<TaxCode, number> = { exempt: 0, '0': 0, '8': 8, '18': 18 };

export type CouponItemInput = { name: string; unit: string; quantity: number; unitPrice4: bigint; totalCents: bigint; tax: TaxCode; type: string; categoryId?: number; itemId?: string | null; sourceItemId?: string | null;
  /** Zbritja në rresht: përqindja (p.sh. "10.00") dhe shuma në cent; totalCents është pas zbritjes */
  discountPercent?: string; discountCents?: bigint };
export type TaxGroup = { tax: TaxCode; letter: string; gross: bigint; net: bigint; vat: bigint };

const roundDiv = (a: bigint, b: bigint) => (a * 2n + b) / (b * 2n); // rrumbullakim gjysmë lart, a,b >= 0

/**
 * Grupet e TVSH-së nga totalet e artikujve (çmimet me TVSH, si në pakicë):
 * TVSH = bruto × n / (100 + n), e rrumbullakuar në cent; baza = bruto − TVSH.
 */
export function taxGroups(items: { tax: TaxCode; totalCents: bigint }[]): TaxGroup[] {
  const order: TaxCode[] = ['exempt', '0', '8', '18'];
  return order.flatMap((tax) => {
    const gross = items.filter((i) => i.tax === tax).reduce((s, i) => s + i.totalCents, 0n);
    if (!items.some((i) => i.tax === tax)) return [];
    const rate = BigInt(TAX_RATE[tax]);
    const vat = rate === 0n ? 0n : roundDiv(gross * rate, 100n + rate);
    return [{ tax, letter: TAX_LETTER[tax], gross, net: gross - vat, vat }];
  });
}

/** Numri i verifikimit: 16 shifra të rastit, unik për kupon. */
export const verificationNo = () => Array.from({ length: 16 }, (_, i) => (i === 0 ? randomInt(1, 10) : randomInt(0, 10))).join('');

export type CouponData = {
  businessId: bigint; couponId: bigint; branchId: bigint; posId: bigint; applicationId: bigint;
  location: string; operatorId: string; verificationNo: string; type: keyof typeof COUPON_TYPE; time: number;
  referenceNo: bigint; items: CouponItemInput[]; payments: { kind: PaymentKind; amountCents: bigint }[];
};

export function buildCoupons(d: CouponData) {
  const groups = taxGroups(d.items);
  const total = groups.reduce((s, g) => s + g.gross, 0n);
  const totalTax = groups.reduce((s, g) => s + g.vat, 0n);
  const tg = groups.map((g) => ({ TaxRate: g.letter, TotalForTax: g.net.toString(), TotalTax: g.vat.toString() }));
  const common = {
    BusinessId: d.businessId.toString(), CouponId: d.couponId.toString(), BranchId: d.branchId.toString(), PosId: d.posId.toString(),
    VerificationNo: d.verificationNo, Type: COUPON_TYPE[d.type], Time: d.time,
    Total: total.toString(), TaxGroups: tg, TotalTax: totalTax.toString(), TotalNoTax: (total - totalTax).toString(),
  };
  const pos = PosCouponMsg.fromObject({
    ...common,
    Location: d.location, OperatorId: d.operatorId, ApplicationId: d.applicationId.toString(), ReferenceNo: d.referenceNo.toString(),
    Items: d.items.map((i) => ({
      Name: i.name, Price: i.unitPrice4.toString(), Unit: i.unit, Quantity: i.quantity, Total: i.totalCents.toString(), TaxRate: TAX_LETTER[i.tax], Type: i.type,
    })),
    Payments: d.payments.map((p) => ({ Type: PAYMENT_TYPE[p.kind], Amount: p.amountCents.toString() })),
    // Price = çmimi për njësi para zbritjes, Total = vlera e rreshtit pas zbritjes; zbritja gjithsej në TotalDiscount (cent)
    TotalDiscount: d.items.reduce((a, i) => a + (i.discountCents ?? 0n), 0n).toString(),
  });
  const citizen = CitizenCouponMsg.fromObject(common);
  return {
    groups, total, totalTax,
    posBase64: Buffer.from(PosCouponMsg.encode(pos).finish()).toString('base64'),
    citizenBase64: Buffer.from(CitizenCouponMsg.encode(citizen).finish()).toString('base64'),
  };
}

/** Nënshkrimi: SHA-256 e tekstit Base64, ECDSA P-256, DER (ASN.1), në Base64. */
export const signBase64 = (base64: string, privateKeyPem: string) =>
  sign('sha256', Buffer.from(base64), createPrivateKey(privateKeyPem)).toString('base64');

export const verifyBase64 = (base64: string, signature: string, publicKeyPem: string) =>
  verify('sha256', Buffer.from(base64), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));

export function newKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    privateKeyPem: privateKey.export({ type: 'sec1', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

/** CSR sipas ATK: C=RKS, O=NUI, OU=Pos ID, L=Branch ID, CN=emri i biznesit; ECDSA me SHA-256. */
/** Nënshkrim DER (SEQUENCE { r INTEGER, s INTEGER }) → r‖s me nga 32 bajte, formati që pret WebCrypto. */
export function derToRaw(der: Buffer, size = 32): Buffer {
  let o = 2;
  if (der[0] !== 0x30) throw new Error('Nënshkrim DER i pavlefshëm');
  if (der[1] & 0x80) o = 2 + (der[1] & 0x7f);
  const out: Buffer[] = [];
  for (let k = 0; k < 2; k++) {
    if (der[o] !== 0x02) throw new Error('Nënshkrim DER i pavlefshëm');
    const len = der[o + 1];
    let v = der.subarray(o + 2, o + 2 + len);
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    out.push(Buffer.concat([Buffer.alloc(size - v.length), v]));
    o += 2 + len;
  }
  return Buffer.concat(out);
}

/**
 * CSR për ATK-në. `signer` është çelësi privat PEM ose një funksion që nënshkruan (DER, ECDSA P-256 / SHA-256)
 * jashtë procesit, p.sh. në KMS: çelësi privat nuk kalon kurrë këtu.
 */
export async function createCsr(
  signer: string | ((data: Buffer) => Promise<Buffer>), publicKeyPem: string, f: { nui: string; posId: string; branchId: string; businessName: string },
) {
  const alg = { name: 'ECDSA', namedCurve: 'P-256' };
  const spki = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  const signDer = typeof signer === 'string'
    ? async (data: Buffer) => sign('sha256', data, createPrivateKey(signer))
    : signer;
  // WebCrypto minimal: çelësi publik eksportohet ashtu siç është, nënshkrimi kthehet nga DER në r‖s (formati i WebCrypto)
  const provider = {
    subtle: {
      exportKey: async () => new Uint8Array(spki).buffer,
      sign: async (_alg: unknown, _key: unknown, data: ArrayBuffer) => new Uint8Array(derToRaw(await signDer(Buffer.from(data)))).buffer,
    },
  };
  const keys = { privateKey: { algorithm: alg, type: 'private' }, publicKey: { algorithm: alg, type: 'public' } };
  const name = new x509.Name([
    { '2.5.4.6': [{ printableString: 'RKS' }] },
    { '2.5.4.10': [f.nui] },
    { '2.5.4.11': [f.posId] },
    { '2.5.4.7': [f.branchId] },
    { '2.5.4.3': [f.businessName] },
  ]);
  const csr = await x509.Pkcs10CertificateRequestGenerator.create({
    name, keys: keys as never, signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
  }, provider as never);
  return csr.toString('pem');
}

/**
 * Çelësi privat ruhet i enkriptuar (AES-256-GCM) me FISCAL_KEY_SECRET. ATK kërkon që çelësi të mos dalë
 * nga pajisja; në SEF në cloud "pajisja" është serveri: në prodhim çelësi duhet në HSM/KMS.
 */
function masterKey() {
  const secret = process.env.FISCAL_KEY_SECRET ?? process.env.JWT_SECRET;
  if (!secret) throw new Error('Mungon FISCAL_KEY_SECRET');
  return createHash('sha256').update(`kontabilist-fiscal:${secret}`).digest();
}
export function encryptKey(pem: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', masterKey(), iv);
  const enc = Buffer.concat([c.update(pem, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}
export function decryptKey(stored: string) {
  const [v, iv, tag, enc] = stored.split(':');
  if (v !== 'v1') throw new Error('Format i panjohur i çelësit');
  const d = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
