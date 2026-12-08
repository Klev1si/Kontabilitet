import Decimal from 'decimal.js';

/** Normat e TVSH-së në Kosovë (2026): standarde, e reduktuar, zero. */
export const VAT_RATES = ['18', '8', '0'] as const;
export type VatRate = (typeof VAT_RATES)[number];

/** Llogaritë e kontrollit nga plani kontabël (shih ledger/chart-template.ts). */
export const CONTROL_ACCOUNTS = {
  receivables: '1200',
  vatDeductible: '1400',
  payables: '2100',
  vatPayable: '2200',
} as const;

/** Detyrimi ndaj doganës kur TVSH dhe dogana nuk paguhen menjëherë nga banka. */
export const CUSTOMS_PAYABLE = '2150';

/** Detyrimi për t'ia kthyer klientit paratë kur nota e kreditit kalon borxhin e mbetur të faturës. */
export const CUSTOMER_REFUNDS = '2120';

/** Furnitori na detyrohet kur nota e tij e kreditit kalon borxhin e mbetur të faturës së blerjes. */
export const SUPPLIER_REFUNDS = '1210';

/** Kosto e mallrave të shitura: diferenca e kostos kur malli i kthehet furnitorit, ose zbritja për mallin e blerë. */
export const COGS = '5100';

/**
 * Llogaritë që lejohen në rreshtat e faturës.
 * Shitje: të hyrat. Blerje: shpenzimet, ose asetet që blihen (stoqe 13xx, parapagime 15xx, pajisje 16xx).
 * Paraja (11xx), klientët, TVSH dhe amortizimi i akumuluar nuk zgjidhen kurrë në rresht.
 */
export function lineAccountAllowed(kind: 'sales' | 'purchase', a: { code: string; type: string }) {
  if ((Object.values(CONTROL_ACCOUNTS) as string[]).includes(a.code) || a.code === CUSTOMS_PAYABLE || a.code === CUSTOMER_REFUNDS || a.code === SUPPLIER_REFUNDS) return false;
  if (kind === 'sales') return a.type === 'revenue';
  if (a.type === 'expense') return true;
  return a.type === 'asset' && /^1[356]/.test(a.code) && a.code !== '1690';
}

export type LineInput = { quantity: string; unitPrice: string; discountPercent: string; vatRate: string; extraDiscountPercent?: string };
export type LineAmounts = { net: string; vat: string; total: string };

const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * Shumat e një rreshti. TVSH llogaritet për çdo rresht dhe rrumbullakohet në cent,
 * kështu totali i faturës është gjithmonë shuma e rreshtave.
 */
export function lineAmounts(l: LineInput): LineAmounts {
  const gross = new Decimal(l.quantity).times(l.unitPrice);
  let afterDiscount = gross.times(new Decimal(100).minus(l.discountPercent)).div(100);
  // Rabati ekstra (vetëm te notat e kreditit) zbatohet mbi çmimin pas zbritjes së parë
  if (l.extraDiscountPercent && !new Decimal(l.extraDiscountPercent).isZero()) {
    afterDiscount = afterDiscount.times(new Decimal(100).minus(l.extraDiscountPercent)).div(100);
  }
  const net = round2(afterDiscount);
  const vat = round2(net.times(l.vatRate).div(100));
  return { net: net.toFixed(2), vat: vat.toFixed(2), total: net.plus(vat).toFixed(2) };
}

export function invoiceTotals(lines: LineAmounts[]) {
  let net = new Decimal(0);
  let vat = new Decimal(0);
  for (const l of lines) {
    net = net.plus(l.net);
    vat = vat.plus(l.vat);
  }
  return { subtotal: net.toFixed(2), vatTotal: vat.toFixed(2), total: net.plus(vat).toFixed(2) };
}

/** Përmbledhja e TVSH-së sipas normës, për faturën dhe më vonë për librat e TVSH-së. */
export function vatBreakdown(lines: (LineAmounts & { vatRate: string })[]) {
  const by = new Map<string, { net: Decimal; vat: Decimal }>();
  for (const l of lines) {
    const k = new Decimal(l.vatRate).toString();
    const cur = by.get(k) ?? { net: new Decimal(0), vat: new Decimal(0) };
    by.set(k, { net: cur.net.plus(l.net), vat: cur.vat.plus(l.vat) });
  }
  return [...by.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([rate, v]) => ({ rate, net: v.net.toFixed(2), vat: v.vat.toFixed(2) }));
}

export type JournalLine = { accountId: string; debit: string; credit: string; memo?: string; projectId?: string | null };

/** Grupimi i rreshtave të librit sipas llogarisë dhe projektit (qendrës së kostos). */
const keyOf = (accountId: string, projectId?: string | null) => `${accountId}|${projectId ?? ''}`;
const fromKey = (k: string) => {
  const [accountId, projectId] = k.split('|');
  return { accountId, projectId: projectId || null };
};

/**
 * Regjistrimi kontabël i një fature.
 *  Shitje:  Dt 1200 Klientët (totali) / Kr të hyrat (neto, sipas llogarisë) / Kr 2200 TVSH e pagueshme
 *  Blerje:  Dt shpenzimi ose aseti (neto) / Dt 1400 TVSH e zbritshme / Kr 2100 Furnitorët (totali)
 * Biznesi që nuk është i regjistruar për TVSH nuk e zbret TVSH-në e blerjeve: ajo shtohet në kosto;
 * po ashtu TVSH e rreshtave të shënuar si të pazbritshëm.
 */
export function invoiceJournalLines(args: {
  kind: 'sales' | 'purchase';
  vatRegistered: boolean;
  /** Blerje: `vatDeductible: false` e çon TVSH-në e rreshtit në kosto (p.sh. përfaqësim, vetura) */
  lines: (LineAmounts & { accountId: string; vatDeductible?: boolean; projectId?: string | null })[];
  control: { receivables: string; payables: string; vatPayable: string; vatDeductible: string };
  memo: string;
}): JournalLine[] {
  const { kind, vatRegistered, lines, control, memo } = args;
  const byAccount = new Map<string, Decimal>();
  let vat = new Decimal(0);
  let total = new Decimal(0);
  for (const l of lines) {
    const deductible = kind === 'sales' || (vatRegistered && l.vatDeductible !== false);
    const amount = deductible ? new Decimal(l.net) : new Decimal(l.total);
    const k = keyOf(l.accountId, l.projectId);
    byAccount.set(k, (byAccount.get(k) ?? new Decimal(0)).plus(amount));
    if (deductible) vat = vat.plus(l.vat);
    total = total.plus(l.total);
  }

  const out: JournalLine[] = [];
  const side = (d: Decimal, debit: boolean) => (debit ? { debit: d.toFixed(2), credit: '0' } : { debit: '0', credit: d.toFixed(2) });
  const isSales = kind === 'sales';

  out.push({ accountId: isSales ? control.receivables : control.payables, ...side(total, isSales), memo });
  for (const [k, amount] of byAccount) {
    if (!amount.isZero()) out.push({ ...fromKey(k), ...side(amount, !isSales), memo });
  }
  if (!vat.isZero()) {
    out.push({ accountId: isSales ? control.vatPayable : control.vatDeductible, ...side(vat, !isSales), memo: `TVSH · ${memo}` });
  }
  // Rreshti i kontrollit (klient/furnitor) shkon i pari në debi për shitjet; për blerjet i fundit.
  return isSales ? out : [...out.slice(1), out[0]];
}

/** TVSH e importit sipas bazës; dogana e llogarit për çdo artikull, kështu lejohet diferencë e vogël. */
export const CUSTOMS_VAT_TOLERANCE = '1.00';

export function customsVatDifference(base: string, vat: string, rate: '18' | '8') {
  const expected = new Decimal(base).times(rate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return { expected: expected.toFixed(2), difference: new Decimal(vat).minus(expected).abs().toFixed(2) };
}

/**
 * Regjistrimi i deklaratës doganore.
 *  Dt 1400 TVSH e zbritshme (TVSH e importit) + Dt kosto/stoqet (dogana + akciza) / Kr banka ose 2150 (totali)
 * Biznesi pa TVSH nuk e zbret: TVSH shtohet në kosto.
 */
export function customsJournalLines(args: {
  vatRegistered: boolean;
  duty: string; excise: string; vat18: string; vat8: string;
  costAccountId: string; creditAccountId: string; vatDeductibleId: string;
  memo: string;
}): JournalLine[] {
  const vat = new Decimal(args.vat18).plus(args.vat8);
  let cost = new Decimal(args.duty).plus(args.excise);
  if (!args.vatRegistered) cost = cost.plus(vat);
  const total = new Decimal(args.duty).plus(args.excise).plus(vat);
  const out: JournalLine[] = [];
  if (args.vatRegistered && !vat.isZero()) {
    out.push({ accountId: args.vatDeductibleId, debit: vat.toFixed(2), credit: '0', memo: `TVSH në import · ${args.memo}` });
  }
  if (!cost.isZero()) out.push({ accountId: args.costAccountId, debit: cost.toFixed(2), credit: '0', memo: `Doganë · ${args.memo}` });
  out.push({ accountId: args.creditAccountId, debit: '0', credit: total.toFixed(2), memo: args.memo });
  return out;
}

/**
 * Regjistrimi i notës së kreditit për shitjen (e kundërta e faturës):
 *  Dt të hyrat (neto, sipas llogarisë) / Dt 2200 TVSH e pagueshme /
 *  Kr 1200 Klientët (sa ul borxhin e faturës) / Kr 2120 Kthime klientëve (pjesa që i kthehet klientit).
 */
export function creditNoteJournalLines(args: {
  lines: (LineAmounts & { accountId: string; projectId?: string | null })[];
  applied: string;
  refund: string;
  accounts: { receivables: string; vatPayable: string; refunds: string };
  memo: string;
}): JournalLine[] {
  const { lines, applied, refund, accounts, memo } = args;
  const byAccount = new Map<string, Decimal>();
  let vat = new Decimal(0);
  for (const l of lines) {
    const k = keyOf(l.accountId, l.projectId);
    byAccount.set(k, (byAccount.get(k) ?? new Decimal(0)).plus(l.net));
    vat = vat.plus(l.vat);
  }
  const out: JournalLine[] = [];
  for (const [k, amount] of byAccount) if (!amount.isZero()) out.push({ ...fromKey(k), debit: amount.toFixed(2), credit: '0', memo });
  if (!vat.isZero()) out.push({ accountId: accounts.vatPayable, debit: vat.toFixed(2), credit: '0', memo: `TVSH · ${memo}` });
  if (new Decimal(applied).gt(0)) out.push({ accountId: accounts.receivables, debit: '0', credit: new Decimal(applied).toFixed(2), memo });
  if (new Decimal(refund).gt(0)) out.push({ accountId: accounts.refunds, debit: '0', credit: new Decimal(refund).toFixed(2), memo: `Për t'u kthyer · ${memo}` });
  return out;
}

/**
 * Regjistrimi i notës së kreditit të furnitorit (e kundërta e faturës së blerjes):
 *  Dt 2100 Furnitorët (sa ul borxhin) / Dt 1210 (pjesa që furnitori na kthen) /
 *  Kr llogaria e rreshtit (neto; me TVSH kur biznesi s'e zbret) / Kr 1400 TVSH e zbritshme.
 * Rreshtat me artikull: Kr stoku sa vlera me të cilën malli del nga magazina (kosto mesatare);
 * diferenca deri te shuma e notës shkon në 5100 (edhe e gjithë shuma kur malli nuk kthehet, p.sh. zbritje).
 */
export function purchaseCreditNoteJournalLines(args: {
  /** `vatDeductible`: si në rreshtin e faturës; i pazbritshëm del nga kosto me TVSH */
  lines: (LineAmounts & { accountId: string; stock?: { accountId: string; value: string } | null; item?: boolean; vatDeductible?: boolean; projectId?: string | null })[];
  vatRegistered: boolean;
  applied: string;
  refund: string;
  accounts: { payables: string; vatDeductible: string; refunds: string; cogs: string };
  memo: string;
}): JournalLine[] {
  const { lines, vatRegistered, applied, refund, accounts, memo } = args;
  // shuma me shenjë: pozitive = kredi
  const credit = new Map<string, Decimal>();
  const add = (acc: string, v: Decimal, projectId?: string | null) => {
    const k = keyOf(acc, projectId);
    credit.set(k, (credit.get(k) ?? new Decimal(0)).plus(v));
  };
  let vat = new Decimal(0);
  for (const l of lines) {
    const deductible = vatRegistered && l.vatDeductible !== false;
    const amount = new Decimal(deductible ? l.net : l.total);
    if (deductible) vat = vat.plus(l.vat);
    if (!l.item) {
      add(l.accountId, amount, l.projectId);
      continue;
    }
    const sv = new Decimal(l.stock?.value ?? 0);
    if (l.stock && !sv.isZero()) add(l.stock.accountId, sv);
    if (!amount.minus(sv).isZero()) add(accounts.cogs, amount.minus(sv), l.projectId);
  }
  const out: JournalLine[] = [];
  if (new Decimal(applied).gt(0)) out.push({ accountId: accounts.payables, debit: new Decimal(applied).toFixed(2), credit: '0', memo });
  if (new Decimal(refund).gt(0)) out.push({ accountId: accounts.refunds, debit: new Decimal(refund).toFixed(2), credit: '0', memo: `Për t'u kthyer nga furnitori · ${memo}` });
  for (const [k, v] of credit) {
    if (v.isZero()) continue;
    out.push({ ...fromKey(k), debit: v.lt(0) ? v.neg().toFixed(2) : '0', credit: v.gt(0) ? v.toFixed(2) : '0', memo });
  }
  if (!vat.isZero()) out.push({ accountId: accounts.vatDeductible, debit: '0', credit: vat.toFixed(2), memo: `TVSH · ${memo}` });
  return out;
}

/**
 * Ndarja e një rreshti të notës për dokumentin e kthimit: vlera bruto, rabati (€), rabati ekstra (€) dhe kostoja për njësi
 * (vlera pa TVSH / sasia). Shuma: bruto − rabati − rabati ekstra = neto.
 */
export function discountBreakdown(l: { quantity: string; unitPrice: string; discountPercent: string; net: string }) {
  const q = new Decimal(l.quantity);
  const raw = q.times(l.unitPrice);
  const gross = round2(raw);
  const afterFirst = round2(raw.times(new Decimal(100).minus(l.discountPercent)).div(100));
  const net = new Decimal(l.net);
  return {
    gross: gross.toFixed(2),
    discount: gross.minus(afterFirst).toFixed(2),
    extraDiscount: afterFirst.minus(net).toFixed(2),
    unitCost: q.isZero() ? '0.00' : net.div(q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
  };
}
