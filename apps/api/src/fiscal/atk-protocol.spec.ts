import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { describe, expect, it } from 'vitest';
import {
  buildCoupons, CitizenCouponMsg, createCsr, decryptKey, encryptKey, newKeyPair, PosCouponMsg, signBase64, taxGroups, verificationNo, verifyBase64,
} from './atk-protocol';

describe('protokolli i ATK-së', () => {
  it('grupet e TVSH-së: TVSH nga çmimi me TVSH, e rrumbullakuar në cent', () => {
    const g = taxGroups([
      { tax: '0', totalCents: 450n }, { tax: '18', totalCents: 600n }, { tax: '8', totalCents: 320n }, { tax: '18', totalCents: 450n },
    ]);
    expect(g.map((x) => [x.letter, x.gross, x.net, x.vat])).toEqual([
      ['C', 450n, 450n, 0n], ['D', 320n, 296n, 24n], ['E', 1050n, 890n, 160n],
    ]);
  });

  it('kuponi serializohet në Protobuf, nënshkrimi verifikohet me çelësin publik', () => {
    const { privateKeyPem, publicKeyPem } = newKeyPair();
    const vno = verificationNo();
    expect(vno).toMatch(/^[1-9]\d{15}$/);
    const c = buildCoupons({
      businessId: 811223344n, couponId: 10n, branchId: 1n, posId: 2n, applicationId: 1234n, location: 'Prishtinë', operatorId: 'Arta',
      verificationNo: vno, type: 'sale', time: 1_764_000_000, referenceNo: 0n,
      items: [
        { name: 'Ujë Rugova', unit: 'copë', quantity: 3, unitPrice4: 5000n, totalCents: 150n, tax: '8', type: 'TT' },
        { name: 'Sendviç', unit: 'copë', quantity: 1.5, unitPrice4: 30000n, totalCents: 450n, tax: '18', type: 'TT' },
      ],
      payments: [{ kind: 'cash', amountCents: 500n }, { kind: 'card', amountCents: 100n }],
    });
    expect(c.total).toBe(600n);
    const pos = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(c.posBase64, 'base64')), { longs: String, enums: Number });
    expect(pos).toMatchObject({
      BusinessId: '811223344', CouponId: '10', PosId: '2', ApplicationId: '1234', VerificationNo: vno, Type: 1, Total: '600', TotalTax: '80', TotalNoTax: '520',
      Items: [expect.objectContaining({ Name: 'Ujë Rugova', Price: '5000', Quantity: 3, Total: '150', TaxRate: 'D' }), expect.objectContaining({ Quantity: 1.5, TaxRate: 'E' })],
      Payments: [{ Type: 1, Amount: '500' }, { Type: 2, Amount: '100' }],
    });
    const citizen = CitizenCouponMsg.toObject(CitizenCouponMsg.decode(Buffer.from(c.citizenBase64, 'base64')), { longs: String });
    expect(citizen).toMatchObject({ BusinessId: '811223344', Total: '600', TotalTax: '80' });
    expect(citizen).not.toHaveProperty('Items');

    const sig = signBase64(c.posBase64, privateKeyPem);
    expect(verifyBase64(c.posBase64, sig, publicKeyPem)).toBe(true);
    expect(verifyBase64(c.citizenBase64, sig, publicKeyPem)).toBe(false);
  });

  it('CSR me subjektin që kërkon ATK', async () => {
    const { privateKeyPem, publicKeyPem } = newKeyPair();
    const pem = await createCsr(privateKeyPem, publicKeyPem, { nui: '811223344', posId: '2', branchId: '1', businessName: 'Market Dardania' });
    expect(pem).toContain('BEGIN CERTIFICATE REQUEST');
    const csr = new x509.Pkcs10CertificateRequest(pem);
    expect(csr.subject).toBe('C=RKS, O=811223344, OU=2, L=1, CN=Market Dardania');
    expect(await csr.verify()).toBe(true);
  });

  it('çelësi privat ruhet i enkriptuar', () => {
    const { privateKeyPem } = newKeyPair();
    const enc = encryptKey(privateKeyPem);
    expect(enc).not.toContain('PRIVATE');
    expect(decryptKey(enc)).toBe(privateKeyPem);
  });
});
