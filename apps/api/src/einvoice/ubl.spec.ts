import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildUbl, parseUbl, taxCategory, unitCode, type UblDocument } from './ubl';

const base: UblDocument = {
  type: 'invoice', number: 'F-7', issueDate: '2026-11-01', dueDate: null, currency: 'EUR', note: null,
  seller: { name: 'Berberi Ardi', nui: '810777888', vatNumber: null, vatRegistered: false, address: 'Rr. Fehmi Agani 3', city: 'Prizren', country: 'XK' },
  buyer: { name: 'Hotel "Ura" & Spa', nui: null, vatNumber: null, address: null, city: null, country: 'AL' },
  iban: null,
  lines: [
    { id: '1', description: 'Prerje flokësh', quantity: '3', unit: 'copë', unitPrice: '3.335', net: '9.01', vatRate: '0', vatExempt: false },
    { id: '2', description: 'Rruajtje', quantity: '1', unit: null, unitPrice: '5', net: '4.50', vatRate: '0', vatExempt: false },
  ],
  subtotal: '13.51', vatTotal: '0.00', total: '13.51',
};

describe('UBL 2.1 / EN 16931', () => {
  it('biznesi pa TVSH: kategoria O pa normë, zbritja si AllowanceCharge, karakteret speciale', () => {
    const xml = buildUbl(base);
    if (process.env.UBL_OUT) writeFileSync(process.env.UBL_OUT, xml);
    expect(xml).toContain('<cbc:ID>O</cbc:ID><cbc:TaxExemptionReason>');
    expect(xml).not.toContain('<cbc:Percent>');
    expect(xml).not.toContain('PartyTaxScheme');
    expect(xml).toContain('Hotel &quot;Ura&quot; &amp; Spa');
    expect(xml).toContain('<cbc:Amount currencyID="EUR">0.50</cbc:Amount>');
    expect(xml).toContain('<cbc:Amount currencyID="EUR">1.00</cbc:Amount>'); // 3 × 3,335 = 10,005 → 10,01 − 9,01 = 1,00
    const back = parseUbl(xml);
    expect(back).toMatchObject({ type: 'invoice', number: 'F-7', total: '13.51', supplier: { name: 'Berberi Ardi', nui: '810777888', vatNumber: null } });
    expect(back.items.map((i) => [i.quantity, i.unit, i.unitPrice])).toEqual([['3', 'copë', '3.0033'], ['1', null, '4.5']]);
  });

  it('TVSH-ja e grupit barazohet me totalin e dokumentit (rrumbullakimet për rresht)', () => {
    const xml = buildUbl({
      ...base, seller: { ...base.seller, vatRegistered: true, vatNumber: '330777888' },
      lines: [
        { id: '1', description: 'A', quantity: '1', unit: 'copë', unitPrice: '0.05', net: '0.05', vatRate: '18', vatExempt: false },
        { id: '2', description: 'B', quantity: '1', unit: 'copë', unitPrice: '0.05', net: '0.05', vatRate: '18', vatExempt: false },
      ],
      subtotal: '0.10', vatTotal: '0.02', total: '0.12',
    });
    expect(xml).toContain('<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">0.02</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">0.10</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">0.02</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:CompanyID>XK330777888</cbc:CompanyID>');
  });

  it('kategoritë dhe njësitë', () => {
    const vat = { seller: { ...base.seller, vatRegistered: true } };
    expect([taxCategory(vat, { vatRate: '18', vatExempt: false }), taxCategory(vat, { vatRate: '0', vatExempt: false }), taxCategory(vat, { vatRate: '0', vatExempt: true }), taxCategory(base, { vatRate: '18', vatExempt: false })])
      .toEqual(['S', 'Z', 'E', 'O']);
    expect(['kg', 'm²', 'orë', 'Copë', 'diçka'].map(unitCode)).toEqual(['KGM', 'MTK', 'HUR', 'H87', 'C62']);
  });

  it('lexon e-faturë PEPPOL me prefiks namespace-i dhe datë pagese te PaymentMeans', () => {
    const xml = `<?xml version="1.0"?><ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
      <cbc:ID>INV 55</cbc:ID><cbc:IssueDate>2026-10-01</cbc:IssueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
      <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Furnitori GmbH</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>DE123456789</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
      <cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentDueDate>2026-10-31</cbc:PaymentDueDate></cac:PaymentMeans>
      <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
      <cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="EUR">119.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
      <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="KGM">4</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Kafe</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">25</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
    </ubl:Invoice>`;
    const r = parseUbl(xml);
    expect(r).toMatchObject({ number: 'INV 55', dueDate: '2026-10-31', total: '119.00', supplier: { name: 'Furnitori GmbH', vatNumber: '123456789' } });
    expect(r.items).toEqual([{ description: 'Kafe', quantity: '4', unit: 'kg', unitPrice: '25', vatRate: 0 }]);
    expect(r.warnings).toEqual(['Norma e TVSH-së 19% nuk ekziston në Kosovë: kontrollojeni']);
    expect(() => parseUbl('<Order/>')).toThrow('nuk është faturë UBL');
  });
});
