import Decimal from 'decimal.js';
import { XMLParser } from 'fast-xml-parser';

/**
 * Fatura elektronike në UBL 2.1 sipas standardit evropian EN 16931 (bërthama që përdorin edhe PEPPOL dhe
 * shumica e sistemeve të e-faturës). Kosova nuk ka ende formatin e vet të detyrueshëm; kur ATK ta publikojë,
 * shtohet si "kanal" (shih channels.ts) pa ndryshuar pjesën tjetër.
 */
export const EN16931 = 'urn:cen.eu:en16931:2017';

export type UblParty = {
  name: string; nui: string | null; vatNumber: string | null; address: string | null; city: string | null; country: string | null; email?: string | null;
};
export type UblLine = {
  id: string; description: string; itemCode?: string | null; quantity: string; unit: string | null; unitPrice: string; net: string; vatRate: string; vatExempt: boolean;
};
export type UblDocument = {
  type: 'invoice' | 'credit_note';
  number: string; issueDate: string; dueDate: string | null; currency: string; note: string | null;
  seller: UblParty & { vatRegistered: boolean };
  buyer: UblParty;
  iban: string | null;
  /** Nota e kreditit: fatura që korrigjon */
  billingReference?: { number: string; issueDate: string } | null;
  lines: UblLine[];
  subtotal: string; vatTotal: string; total: string;
};

/** Njësitë sipas UN/ECE Rec. 20 (kodi i detyrueshëm në UBL). */
const UNITS: Record<string, string> = {
  'copë': 'H87', cope: 'H87', copa: 'H87', pcs: 'H87', kg: 'KGM', g: 'GRM', t: 'TNE', ton: 'TNE', l: 'LTR', litër: 'LTR', ml: 'MLT',
  m: 'MTR', 'm²': 'MTK', m2: 'MTK', 'm³': 'MTQ', m3: 'MTQ', km: 'KMT', orë: 'HUR', ore: 'HUR', 'ditë': 'DAY', dite: 'DAY', muaj: 'MON',
  pako: 'PK', kuti: 'BX', thes: 'BG', paletë: 'PF', set: 'SET', palë: 'PR',
};
export const unitCode = (u: string | null) => UNITS[(u ?? '').trim().toLowerCase()] ?? 'C62';
const UNIT_NAMES = Object.fromEntries(Object.entries(UNITS).reverse().map(([k, v]) => [v, k]));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const amt = (v: Decimal.Value) => new Decimal(v).toFixed(2);
const tag = (name: string, value: string | null | undefined, attrs = '') => (value === null || value === undefined || value === '' ? '' : `<${name}${attrs}>${esc(value)}</${name}>`);

/** Kategoria e TVSH-së (UNCL 5305): S normë standarde/e ulët, Z normë zero, E e liruar, O jashtë fushës (biznes pa TVSH). */
export function taxCategory(doc: Pick<UblDocument, 'seller'>, l: Pick<UblLine, 'vatRate' | 'vatExempt'>) {
  if (!doc.seller.vatRegistered) return 'O';
  if (l.vatExempt) return 'E';
  return Number(l.vatRate) > 0 ? 'S' : 'Z';
}
const EXEMPTION: Record<string, string> = {
  E: 'Furnizim i liruar nga TVSH sipas Ligjit për TVSH-në të Kosovës',
  O: 'Shitësi nuk është i regjistruar për TVSH',
};

function party(p: UblParty, opts: { vat: boolean }) {
  const country = (p.country || 'XK').toUpperCase();
  return `<cac:Party>${p.nui ? `<cac:PartyIdentification>${tag('cbc:ID', p.nui)}</cac:PartyIdentification>` : ''}`
    + `<cac:PartyName>${tag('cbc:Name', p.name)}</cac:PartyName>`
    + `<cac:PostalAddress>${tag('cbc:StreetName', p.address)}${tag('cbc:CityName', p.city)}<cac:Country>${tag('cbc:IdentificationCode', country)}</cac:Country></cac:PostalAddress>`
    + (opts.vat && p.vatNumber ? `<cac:PartyTaxScheme>${tag('cbc:CompanyID', /^[A-Z]{2}/.test(p.vatNumber) ? p.vatNumber : `${country}${p.vatNumber}`)}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : '')
    + `<cac:PartyLegalEntity>${tag('cbc:RegistrationName', p.name)}${tag('cbc:CompanyID', p.nui)}</cac:PartyLegalEntity>`
    + (p.email ? `<cac:Contact>${tag('cbc:ElectronicMail', p.email)}</cac:Contact>` : '')
    + `</cac:Party>`;
}

export function buildUbl(doc: UblDocument): string {
  const credit = doc.type === 'credit_note';
  const root = credit ? 'CreditNote' : 'Invoice';
  const cur = ` currencyID="${esc(doc.currency)}"`;
  // Grupimi i TVSH-së sipas kategorisë dhe normës (BG-23)
  const groups = new Map<string, { cat: string; rate: string; base: Decimal; vat: Decimal }>();
  for (const l of doc.lines) {
    const cat = taxCategory(doc, l);
    const rate = cat === 'O' ? '' : new Decimal(l.vatRate).toString();
    const k = `${cat}|${rate}`;
    const g = groups.get(k) ?? { cat, rate, base: new Decimal(0), vat: new Decimal(0) };
    g.base = g.base.plus(l.net);
    g.vat = g.vat.plus(cat === 'S' ? new Decimal(l.net).times(l.vatRate).div(100) : 0);
    groups.set(k, g);
  }
  // TVSH-ja e grupeve rregullohet që shuma të jetë sa totali i dokumentit (rrumbullakimet për rresht)
  const list = [...groups.values()].map((g) => ({ ...g, vat: g.vat.toDecimalPlaces(2, Decimal.ROUND_HALF_UP) }));
  const diff = new Decimal(doc.vatTotal).minus(list.reduce((s, g) => s.plus(g.vat), new Decimal(0)));
  const biggest = list.filter((g) => g.cat === 'S').sort((a, b) => b.vat.cmp(a.vat))[0];
  if (biggest && !diff.isZero()) biggest.vat = biggest.vat.plus(diff);
  const taxCat = (cat: string, rate: string, el = 'cac:TaxCategory') => `<${el}>${tag('cbc:ID', cat)}${cat === 'O' ? '' : tag('cbc:Percent', rate)}`
    + (EXEMPTION[cat] ? tag('cbc:TaxExemptionReason', EXEMPTION[cat]) : '') + `<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></${el}>`;

  const lines = doc.lines.map((l) => {
    const cat = taxCategory(doc, l);
    const gross = new Decimal(l.quantity).times(l.unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const allowance = gross.minus(l.net);
    return `<cac:${root}Line>${tag('cbc:ID', l.id)}`
      + `<cbc:${credit ? 'CreditedQuantity' : 'InvoicedQuantity'} unitCode="${unitCode(l.unit)}">${new Decimal(l.quantity).toString()}</cbc:${credit ? 'CreditedQuantity' : 'InvoicedQuantity'}>`
      + `<cbc:LineExtensionAmount${cur}>${amt(l.net)}</cbc:LineExtensionAmount>`
      + (allowance.gt(0) ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode>95</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>Zbritje</cbc:AllowanceChargeReason><cbc:Amount${cur}>${amt(allowance)}</cbc:Amount></cac:AllowanceCharge>` : '')
      + `<cac:Item>${tag('cbc:Name', l.description.slice(0, 200))}${l.itemCode ? `<cac:SellersItemIdentification>${tag('cbc:ID', l.itemCode)}</cac:SellersItemIdentification>` : ''}`
      + `${taxCat(cat, new Decimal(l.vatRate).toString(), 'cac:ClassifiedTaxCategory').replace(/<cbc:TaxExemptionReason>.*?<\/cbc:TaxExemptionReason>/, '')}</cac:Item>`
      + `<cac:Price><cbc:PriceAmount${cur}>${new Decimal(l.unitPrice).toDecimalPlaces(4).toString()}</cbc:PriceAmount></cac:Price>`
      + `</cac:${root}Line>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`
    + `${tag('cbc:CustomizationID', EN16931)}${tag('cbc:ID', doc.number)}${tag('cbc:IssueDate', doc.issueDate)}`
    + (!credit ? tag('cbc:DueDate', doc.dueDate) : '')
    + `<cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${credit ? '381' : '380'}</cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>`
    + tag('cbc:Note', doc.note) + tag('cbc:DocumentCurrencyCode', doc.currency)
    + (doc.billingReference ? `<cac:BillingReference><cac:InvoiceDocumentReference>${tag('cbc:ID', doc.billingReference.number)}${tag('cbc:IssueDate', doc.billingReference.issueDate)}</cac:InvoiceDocumentReference></cac:BillingReference>` : '')
    + `<cac:AccountingSupplierParty>${party(doc.seller, { vat: doc.seller.vatRegistered })}</cac:AccountingSupplierParty>`
    + `<cac:AccountingCustomerParty>${party(doc.buyer, { vat: true })}</cac:AccountingCustomerParty>`
    + (doc.iban ? `<cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>${credit ? '' : tag('cbc:PaymentID', doc.number)}<cac:PayeeFinancialAccount>${tag('cbc:ID', doc.iban.replace(/\s/g, ''))}</cac:PayeeFinancialAccount></cac:PaymentMeans>` : '')
    + `<cac:TaxTotal><cbc:TaxAmount${cur}>${amt(doc.vatTotal)}</cbc:TaxAmount>`
    + list.map((g) => `<cac:TaxSubtotal><cbc:TaxableAmount${cur}>${amt(g.base)}</cbc:TaxableAmount><cbc:TaxAmount${cur}>${amt(g.vat)}</cbc:TaxAmount>${taxCat(g.cat, g.rate)}</cac:TaxSubtotal>`).join('')
    + `</cac:TaxTotal>`
    + `<cac:LegalMonetaryTotal><cbc:LineExtensionAmount${cur}>${amt(doc.subtotal)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount${cur}>${amt(doc.subtotal)}</cbc:TaxExclusiveAmount>`
    + `<cbc:TaxInclusiveAmount${cur}>${amt(doc.total)}</cbc:TaxInclusiveAmount><cbc:PayableAmount${cur}>${amt(doc.total)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`
    + lines + `</${root}>\n`;
}

// ---------- Leximi i e-faturës së furnitorit ----------

export type ParsedUbl = {
  type: 'invoice' | 'credit_note';
  number: string | null; issueDate: string | null; dueDate: string | null; currency: string;
  supplier: { name: string | null; nui: string | null; vatNumber: string | null };
  buyer: { name: string | null; nui: string | null; vatNumber: string | null };
  total: string | null;
  lines: { vatRate: 18 | 8 | 0; base: string; vat: string }[];
  items: { description: string; quantity: string; unit: string | null; unitPrice: string; vatRate: 18 | 8 | 0 }[];
  warnings: string[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type X = any;
const text = (v: X): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') return v['#text'] !== undefined ? String(v['#text']).trim() : null;
  return String(v).trim();
};
const arr = (v: X): X[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const rateOf = (n: number): 18 | 8 | 0 | null => (Math.abs(n - 18) < 0.01 ? 18 : Math.abs(n - 8) < 0.01 ? 8 : Math.abs(n) < 0.01 ? 0 : null);
const digits = (v: string | null) => (v ? v.replace(/^[A-Z]{2}/i, '').replace(/\s/g, '') || null : null);

export function isUbl(buf: Buffer) {
  const head = buf.subarray(0, 2048).toString('utf8');
  return /<(\w+:)?(Invoice|CreditNote)\b[^>]*urn:oasis:names:specification:ubl/.test(head);
}

/** Lexon faturën UBL 2.1 / EN 16931 (edhe PEPPOL BIS 3) të furnitorit: furnitori, numri, datat, TVSH sipas normës dhe rreshtat. */
export function parseUbl(xml: string): ParsedUbl {
  const p = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, processEntities: true });
  let doc: X;
  try {
    doc = p.parse(xml);
  } catch {
    throw new Error('Skedari XML nuk lexohet');
  }
  const root = doc.Invoice ?? doc.CreditNote;
  if (!root) throw new Error('Skedari nuk është faturë UBL (Invoice ose CreditNote)');
  const type = doc.Invoice ? 'invoice' : 'credit_note';
  const warnings: string[] = [];
  const partyOf = (x: X) => {
    const pt = x?.Party ?? {};
    const vat = arr(pt.PartyTaxScheme).map((s) => text(s.CompanyID)).find(Boolean) ?? null;
    const nui = text(pt.PartyLegalEntity?.CompanyID) ?? arr(pt.PartyIdentification).map((i) => text(i.ID)).find((v) => v && /^\d{8,10}$/.test(v)) ?? null;
    return { name: text(pt.PartyLegalEntity?.RegistrationName) ?? text(arr(pt.PartyName)[0]?.Name), nui: digits(nui), vatNumber: digits(vat) };
  };
  const currency = text(root.DocumentCurrencyCode) ?? 'EUR';
  if (currency !== 'EUR') warnings.push(`Fatura është në ${currency}: shumat duhen kthyer në euro`);
  const lines: ParsedUbl['lines'] = [];
  for (const t of arr(root.TaxTotal)) {
    for (const s of arr(t.TaxSubtotal)) {
      const pct = Number(text(s.TaxCategory?.Percent) ?? 0);
      const r = rateOf(pct);
      if (r === null) warnings.push(`Norma e TVSH-së ${pct}% nuk ekziston në Kosovë: kontrollojeni`);
      lines.push({ vatRate: r ?? 0, base: new Decimal(text(s.TaxableAmount) ?? 0).toFixed(2), vat: new Decimal(text(s.TaxAmount) ?? 0).toFixed(2) });
    }
  }
  const items = arr(root.InvoiceLine ?? root.CreditNoteLine).map((l) => {
    const q = new Decimal(text(l.InvoicedQuantity ?? l.CreditedQuantity) ?? 1);
    const net = new Decimal(text(l.LineExtensionAmount) ?? 0);
    const pct = Number(text(l.Item?.ClassifiedTaxCategory?.Percent) ?? 0);
    const unit = typeof (l.InvoicedQuantity ?? l.CreditedQuantity) === 'object' ? (l.InvoicedQuantity ?? l.CreditedQuantity)['@unitCode'] : null;
    return {
      description: text(l.Item?.Name) ?? text(l.Item?.Description) ?? 'Pa përshkrim',
      quantity: q.toString(), unit: unit ? UNIT_NAMES[unit] ?? null : null,
      // Çmimi neto për njësi (pas zbritjeve të rreshtit), që rreshti të japë saktësisht vlerën e faturës
      unitPrice: q.isZero() ? net.toFixed(4) : net.div(q).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
      vatRate: rateOf(pct) ?? 0,
    };
  });
  const total = text(root.LegalMonetaryTotal?.PayableAmount) ?? text(root.LegalMonetaryTotal?.TaxInclusiveAmount);
  const due = text(root.DueDate) ?? arr(root.PaymentMeans).map((m) => text(m.PaymentDueDate)).find(Boolean) ?? null;
  return {
    type, number: text(root.ID), issueDate: text(root.IssueDate), dueDate: due, currency,
    supplier: partyOf(root.AccountingSupplierParty), buyer: partyOf(root.AccountingCustomerParty),
    total: total ? new Decimal(total).toFixed(2) : null, lines, items, warnings,
  };
}
