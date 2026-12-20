import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCoupons, taxLetter } from './coupon';
import { createCsr, decryptSecret, encryptSecret, generateDeviceKey, newVerificationNo, qrCodeString, signBase64Payload, verifyBase64Payload } from './crypto';
import { CouponType, decodeCitizenCoupon, decodePosCoupon, encodeCitizenCoupon, encodePosCoupon, PaymentType } from './protobuf';

const device = { businessId: '811111111', branchId: '1', posId: '1', applicationId: '1234', location: 'Prishtinë', itemType: 'TT' };

/** Shembulli zyrtar i ATK-së (pos-golang/model_builder.go), i përkthyer në rreshta fature. */
const officialExample = {
  vatRegistered: true,
  paymentMethod: 'cash' as const,
  lines: [
    { description: 'uje rugove', unit: 'cope', quantity: '3', unitPrice: '1.50', discountPct: '0', vatRate: '0', net: '4.50', vat: '0.00', gross: '4.50' },
    { description: 'sendviq', unit: 'cope', quantity: '2', unitPrice: '2.5424', discountPct: '0', vatRate: '18', net: '5.08', vat: '0.92', gross: '6.00' },
    { description: 'buke', unit: 'cope', quantity: '4', unitPrice: '0.7407', discountPct: '0', vatRate: '8', net: '2.96', vat: '0.24', gross: '3.20' },
    { description: 'machiato e madhe', unit: 'cope', quantity: '3', unitPrice: '1.2712', discountPct: '0', vatRate: '18', net: '3.81', vat: '0.69', gross: '4.50' },
  ],
  netTotal: '16.35',
  vatTotal: '1.85',
  grossTotal: '18.20',
};

describe('Kuponi i ATK-së', () => {
  const meta = { couponId: 10n, type: CouponType.Sale, referenceNo: 0n, verificationNo: '1234567890123456', time: new Date('2024-09-24T06:11:29Z'), operator: 'Kushtrimi' };

  it('ndërton totalet dhe grupet e tatimit si te shembulli zyrtar', () => {
    const { pos, citizen } = buildCoupons(officialExample, device, meta);
    expect(pos.Total).toBe(1820n);
    expect(pos.Items.reduce((sum, item) => sum + item.Total, 0n)).toBe(pos.Total);
    expect(pos.TotalTax).toBe(185n);
    expect(pos.TotalNoTax).toBe(1635n);
    expect(pos.TaxGroups).toEqual([
      { TaxRate: 'C', TotalForTax: 450n, TotalTax: 0n },
      { TaxRate: 'D', TotalForTax: 296n, TotalTax: 24n },
      { TaxRate: 'E', TotalForTax: 889n, TotalTax: 161n },
    ]);
    expect(pos.Items[0]).toMatchObject({ Name: 'uje rugove', Price: 15000n, Quantity: 3, Total: 450n, TaxRate: 'C', Type: 'TT' });
    expect(pos.Items[1]).toMatchObject({ Total: 600n, TaxRate: 'E' });
    expect(pos.Payments).toEqual([{ Type: PaymentType.Cash, Amount: 1820n }]);
    expect(citizen).toMatchObject({ BusinessId: 811111111n, CouponId: 10n, Total: 1820n, TotalTax: 185n, TotalNoTax: 1635n, VerificationNo: meta.verificationNo });
    expect(citizen.TaxGroups).toEqual(pos.TaxGroups);
  });

  it('shkronjat e TVSH-së: A pa TVSH, C 0%, D 8%, E 18%', () => {
    expect(taxLetter('18', true)).toBe('E');
    expect(taxLetter('8', true)).toBe('D');
    expect(taxLetter('0', true)).toBe('C');
    expect(taxLetter('0', false)).toBe('A');
  });

  it('zbritja shkon te TotalDiscount', () => {
    const { pos } = buildCoupons(
      {
        vatRegistered: true, paymentMethod: 'card',
        lines: [{ description: 'Shërbim', unit: 'orë', quantity: '2', unitPrice: '10.0000', discountPct: '10', vatRate: '18', net: '18.00', vat: '3.24', gross: '21.24' }],
        netTotal: '18.00', vatTotal: '3.24', grossTotal: '21.24',
      },
      device,
      meta,
    );
    expect(pos.Items[0]).toMatchObject({ Price: 118000n, Total: 2124n });
    expect(pos.TotalDiscount).toBe(236n);
    expect(pos.Payments[0].Type).toBe(PaymentType.CreditCard);
  });

  it('Protobuf: kodimi dhe leximi japin të njëjtin kupon', () => {
    const { pos, citizen } = buildCoupons(officialExample, device, { ...meta, type: CouponType.Return, referenceNo: 9n });
    const back = decodePosCoupon(encodePosCoupon(pos));
    expect(back).toMatchObject({ ...pos, TransactionNo: 0n });
    expect(decodeCitizenCoupon(encodeCitizenCoupon(citizen))).toEqual(citizen);
  });

  it('Protobuf: vlerat parazgjedhur nuk shkruhen (proto3)', () => {
    const buf = encodeCitizenCoupon({ BusinessId: 1n, CouponId: 0n, BranchId: 0n, PosId: 0n, VerificationNo: '', Type: CouponType.Sale, Time: 0n, Total: 0n, TaxGroups: [], TotalTax: 0n, TotalNoTax: 0n });
    expect(buf.toString('hex')).toBe('0801' + '3001');
  });
});

describe('Nënshkrimi dhe QR', () => {
  const key = generateDeviceKey();

  it('nënshkruan tekstin Base64 me ECDSA P-256/SHA-256 dhe verifikohet me çelësin publik', async () => {
    const { createPublicKey } = await import('node:crypto');
    const pub = createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
    const details = Buffer.from('kupon').toString('base64');
    const sig = signBase64Payload(details, key);
    expect(verifyBase64Payload(details, sig, pub)).toBe(true);
    expect(verifyBase64Payload(details + 'x', sig, pub)).toBe(false);
  });

  it('QR = <CitizenCoupon Base64>|<nënshkrimi>', () => {
    const qr = qrCodeString(Buffer.from([8, 1]), key);
    const [data, sig] = qr.split('|');
    expect(data).toBe('CAE=');
    expect(Buffer.from(sig, 'base64')[0]).toBe(0x30); // ASN.1 SEQUENCE
  });

  it('CSR me subjektin që kërkon ATK-ja dhe nënshkrim të vlefshëm', () => {
    const csr = createCsr(key, { nui: '811111111', posId: '1', branchId: '2', businessName: 'Biznesi Ë Ç' });
    expect(csr).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----/);
    let out: string;
    try {
      const dir = mkdtempSync(path.join(tmpdir(), 'csr-'));
      writeFileSync(path.join(dir, 'r.csr'), csr);
      out = execFileSync('openssl', ['req', '-in', path.join(dir, 'r.csr'), '-noout', '-verify', '-subject', '-nameopt', 'utf8,sep_comma_plus'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; // pa openssl në këtë makinë
      throw e;
    }
    expect(out).toContain('C=RKS');
    expect(out).toContain('L=2');
    expect(out).toContain('O=811111111');
    expect(out).toContain('OU=1');
    expect(out).toContain('CN=Biznesi Ë Ç');
  });

  it('çelësi privat ruhet i enkriptuar', () => {
    const secret = 'sekret-test-sekret-test-sekret-test-123';
    const enc = encryptSecret(key, secret);
    expect(enc).not.toContain('PRIVATE');
    expect(decryptSecret(enc, secret)).toBe(key);
    expect(() => decryptSecret(enc, 'tjeter-sekret-tjeter-sekret-tjeter-123')).toThrow();
  });

  it('numri i verifikimit ka 16 karaktere A-Z0-9', () => {
    expect(newVerificationNo()).toMatch(/^[A-Z0-9]{16}$/);
  });
});

import { atkErrorText } from '../fiscal-provider';
describe('atkErrorText', () => {
  it('lexon gabime string, objekt dhe bosh', () => {
    expect(atkErrorText({ error: 'not found' }, 404)).toBe('not found');
    expect(atkErrorText({ error: { code: 7, message: 'POS not registered' } }, 404)).toBe('POS not registered (7)');
    expect(atkErrorText({ error: { foo: 1 } }, 404)).toBe('{"foo":1}');
    expect(atkErrorText({}, 404)).toBe('HTTP 404');
  });
});
