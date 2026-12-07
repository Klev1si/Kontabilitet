import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { XMLParser } from 'fast-xml-parser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
delete process.env.SMTP_URL;

let app: INestApplication;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type X = any;
const parse = (xml: string): X => new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml);
const v = (x: X) => (typeof x === 'object' ? x['#text'] : x);
const arr = (x: X) => (Array.isArray(x) ? x : [x]);
const cents = (x: X) => Math.round(Number(v(x)) * 100);

/** E-fatura UBL 2.1 / EN 16931: eksporti i faturës dhe notës së kreditit, leximi i e-faturës së furnitorit. */
describe('E-fatura (UBL / EN 16931)', () => {
  let office: ReturnType<typeof request.agent>;
  let b: string;
  let buyerBiz: string;
  let acc: Record<string, string>;
  let invoiceId: string;
  let xml: string;

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    office = request.agent(app.getHttpServer());
    const r = await office.post('/auth/register').send({ firmName: 'Zyra E-fatura', fullName: 'Kontabilisti', email: 'zyra-efatura@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await office.post('/businesses').send({ firmId: r.body.firmId, name: 'Shitësi Elektronik Sh.p.k.', nui: '811660001', vatNumber: '330660001', categoryKey: 'services', vatRegistered: true, address: 'Rr. Nëna Terezë 1', municipality: 'Prishtinë' })).body.id;
    buyerBiz = (await office.post('/businesses').send({ firmId: r.body.firmId, name: 'Blerësi Elektronik Sh.p.k.', nui: '811660002', vatNumber: '330660002', categoryKey: 'services', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await office.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await office.post(`/businesses/${b}/bank/accounts`).send({ name: 'Banka', iban: 'XK05 1212 0123 4567 8906' });
    const buyer = (await office.post(`/businesses/${b}/partners`).send({ name: 'Blerësi Elektronik Sh.p.k.', nui: '811660002', vatNumber: '330660002', address: 'Rr. B 2', city: 'Pejë', email: 'financa@bleresi.test' })).body.id;
    const inv = await office.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: buyer, issueDate: '2026-11-10', dueDate: '2026-11-25', notes: 'Shërbime të nëntorit',
      lines: [
        { description: 'Konsulencë & analizë <IT>', accountId: acc['4200'], quantity: 3, unit: 'orë', unitPrice: 33.333, discountPercent: 10, vatRate: 18 },
        { description: 'Libër teknik', accountId: acc['4200'], quantity: 2, unit: 'copë', unitPrice: 12.5, vatRate: 8 },
        { description: 'Trajnim i liruar', accountId: acc['4200'], quantity: 1, unitPrice: 100, vatRate: 0, vatExempt: true },
      ] });
    expect(inv.status).toBe(201);
    invoiceId = inv.body.id;
    expect((await office.post(`/businesses/${b}/invoices/${invoiceId}/issue`)).status).toBe(200);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('eksporti: UBL 2.1 me EN 16931, palët, TVSH sipas kategorisë dhe totalet që përputhen', async () => {
    const r = await office.get(`/businesses/${b}/invoices/${invoiceId}/ubl`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/xml');
    expect(r.headers['content-disposition']).toContain('e-fatura-2026-0001.xml');
    xml = r.text;
    expect(xml).toContain('Konsulencë &amp; analizë &lt;IT&gt;');
    const d = parse(xml).Invoice;
    expect(v(d.CustomizationID)).toBe('urn:cen.eu:en16931:2017');
    expect([v(d.ID), v(d.IssueDate), v(d.DueDate), v(d.InvoiceTypeCode), v(d.DocumentCurrencyCode)]).toEqual(['2026-0001', '2026-11-10', '2026-11-25', '380', 'EUR']);
    const seller = d.AccountingSupplierParty.Party;
    expect(v(seller.PartyTaxScheme.CompanyID)).toBe('XK330660001');
    expect(v(seller.PartyLegalEntity.CompanyID)).toBe('811660001');
    expect(v(d.AccountingCustomerParty.Party.PartyLegalEntity.RegistrationName)).toBe('Blerësi Elektronik Sh.p.k.');
    expect(v(d.PaymentMeans.PayeeFinancialAccount.ID)).toBe('XK051212012345678906');
    const lines = arr(d.InvoiceLine);
    expect(lines.map((l: X) => [v(l.InvoicedQuantity), l.InvoicedQuantity['@unitCode'], v(l.Item.ClassifiedTaxCategory.ID)])).toEqual([['3', 'HUR', 'S'], ['2', 'H87', 'S'], ['1', 'C62', 'E']]);
    // BR-CO-10: shuma e rreshtave = LineExtensionAmount; BR-LIN-04: rreshti = sasia × çmimi − zbritja
    const sumLines = lines.reduce((s: number, l: X) => s + cents(l.LineExtensionAmount), 0);
    const t = d.LegalMonetaryTotal;
    expect(sumLines).toBe(cents(t.LineExtensionAmount));
    for (const l of lines) {
      const allowance = l.AllowanceCharge ? cents(l.AllowanceCharge.Amount) : 0;
      expect(Math.round(Number(v(l.InvoicedQuantity)) * Number(v(l.Price.PriceAmount)) * 100) - allowance).toBe(cents(l.LineExtensionAmount));
    }
    // BR-CO-14/15: TVSH = shuma e nëntotaleve; me TVSH = pa TVSH + TVSH
    const subs = arr(d.TaxTotal.TaxSubtotal);
    expect(subs.map((s: X) => [v(s.TaxCategory.ID), v(s.TaxCategory.Percent), v(s.TaxableAmount), v(s.TaxAmount)])).toEqual([
      ['S', '18', '90.00', '16.20'], ['S', '8', '25.00', '2.00'], ['E', '0', '100.00', '0.00']]);
    expect(subs.reduce((s: number, x: X) => s + cents(x.TaxAmount), 0)).toBe(cents(d.TaxTotal.TaxAmount));
    expect(cents(t.TaxInclusiveAmount)).toBe(cents(t.TaxExclusiveAmount) + cents(d.TaxTotal.TaxAmount));
    expect(v(t.PayableAmount)).toBe('233.20');
    expect(subs[2].TaxCategory.TaxExemptionReason).toBeTruthy();
  });

  it('nota e kreditit: CreditNote 381 me referencën e faturës', async () => {
    const inv = (await office.get(`/businesses/${b}/invoices/${invoiceId}`)).body;
    const n = await office.post(`/businesses/${b}/credit-notes`).send({ invoiceId, issueDate: '2026-11-20', reason: 'Libri u kthye', returnGoods: false,
      lines: [{ invoiceLineId: inv.lines[1].id, quantity: 1 }] });
    expect(n.status).toBe(201);
    const r = await office.get(`/businesses/${b}/credit-notes/${n.body.id}/ubl`);
    expect(r.status).toBe(200);
    const d = parse(r.text).CreditNote;
    expect([v(d.CreditNoteTypeCode), v(d.BillingReference.InvoiceDocumentReference.ID)]).toEqual(['381', '2026-0001']);
    expect(v(arr(d.CreditNoteLine)[0].CreditedQuantity)).toBe('1');
    expect(v(d.LegalMonetaryTotal.PayableAmount)).toBe('13.50');
    // dërgimi me email me XML-në bashkëngjitur (pa SMTP regjistrohet)
    for (const path of [`invoices/${invoiceId}`, `credit-notes/${n.body.id}`]) {
      const m = await office.post(`/businesses/${b}/${path}/email`).send({ attachXml: true });
      expect(m.status).toBeLessThan(300);
      expect(m.body.status).not.toBe('failed');
    }
  });

  it('importi: e-fatura e furnitorit plotëson blerjen me rreshtat dhe TVSH-në', async () => {
    // Blerësi ka shitësin si furnitor me NUI
    await office.post(`/businesses/${buyerBiz}/partners`).send({ name: 'Shitësi Elektronik', nui: '811660001', isCustomer: false, isSupplier: true });
    const r = await office.post(`/businesses/${buyerBiz}/ocr/invoice`).attach('file', Buffer.from(xml, 'utf8'), { filename: 'e-fatura.xml', contentType: 'application/xml' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      engine: 'ubl', confidence: 'high', number: '2026-0001', issueDate: '2026-11-10', dueDate: '2026-11-25', total: '233.20',
      supplier: { nui: '811660001', vatNumber: '330660001' }, partner: { matchedBy: 'nui' },
    });
    expect(r.body.lines).toEqual([{ vatRate: 18, base: '90.00', vat: '16.20' }, { vatRate: 8, base: '25.00', vat: '2.00' }, { vatRate: 0, base: '100.00', vat: '0.00' }]);
    expect(r.body.items.map((i: { description: string; quantity: string; unitPrice: string }) => [i.description, i.quantity, i.unitPrice]))
      .toEqual([['Konsulencë & analizë <IT>', '3', '30'], ['Libër teknik', '2', '12.5'], ['Trajnim i liruar', '1', '100']]);
    expect(r.body.warnings).toEqual([]);
    // Një biznes tjetër si blerës: paralajmërim
    const other = await office.post(`/businesses/${b}/ocr/invoice`).attach('file', Buffer.from(xml, 'utf8'), { filename: 'e-fatura.xml', contentType: 'application/xml' });
    expect(other.body.warnings[0]).toContain('Blerësi në e-faturë është Blerësi Elektronik');
  });

  it('refuzon draftin, blerjen dhe XML-në që nuk është faturë', async () => {
    const draft = await office.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: (await office.get(`/businesses/${b}/partners`)).body[0].id, issueDate: '2026-11-12',
      lines: [{ description: 'X', accountId: acc['4200'], quantity: 1, unitPrice: 1, vatRate: 18 }] });
    expect((await office.get(`/businesses/${b}/invoices/${draft.body.id}/ubl`)).status).toBe(400);
    const bad = await office.post(`/businesses/${buyerBiz}/ocr/invoice`).attach('file', Buffer.from('<Order xmlns="urn:x"><ID>1</ID></Order>'), { filename: 'porosi.xml', contentType: 'application/xml' });
    expect(bad.status).toBe(400);
    const ch = (await office.get(`/businesses/${b}/einvoice/channels`)).body;
    expect(ch.map((c: { key: string; available: boolean }) => [c.key, c.available])).toEqual([['download', true], ['email', true], ['atk', false]]);
  });
});
