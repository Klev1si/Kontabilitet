import Decimal from 'decimal.js';

/**
 * Librat e shitjeve dhe blerjeve dhe formulari i deklaratës së TVSH-së (TV) në renditjen e kutive të ATK-së,
 * sipas udhëzuesve "Udhëzues për plotësimin e Librit të Shitjes/Blerjes me TVSH" (ATK, 2024) dhe formularit TV-A7.
 * Vlerat në kuti janë baza (pa TVSH); TVSH-ja e kolonave K1/K2 llogaritet nga baza si në EDI.
 */

export type SalesBox = '9' | '10a' | '10b' | '10c' | '11' | '12' | '16' | '20' | '24' | '28' | '14' | '18' | '22' | '26';
export type PurchaseBox = '31' | '32' | '33' | '34' | '35' | '39' | '43' | '47' | '53' | '57' | '61' | '65' | '37' | '41' | '45' | '49' | '51' | '55' | '59' | '63';

export const SALES_COLUMNS: { key: SalesBox | '10' | 'K1' | 'K2' | '30'; label: string }[] = [
  { key: '9', label: '[9] Furnizime të liruara pa të drejtë kreditimi (neni 27, 28)' },
  { key: '10a', label: '[10a] Furnizime shërbimesh jashtë Kosovës (neni 20)' },
  { key: '10b', label: '[10b] Furnizime vendore me ngarkesë të kundërt' },
  { key: '10c', label: '[10c] Furnizime tjera të liruara me të drejtë kreditimi (neni 32, 33)' },
  { key: '10', label: '[10] Gjithsej furnizime të liruara me të drejtë kreditimi' },
  { key: '11', label: '[11] Eksportet e mallrave (neni 31)' },
  { key: '12', label: '[12] Furnizime të tatueshme me 18%' },
  { key: '16', label: '[16] Nota debitore e lëshuar / nota kreditore e pranuar 18%' },
  { key: '20', label: '[20] Fatura e pranuar për borxhin e keq 18%' },
  { key: '24', label: '[24] Rregullimet për rritje të TVSH-së 18%' },
  { key: '28', label: '[28] Blerjet me ngarkesë të kundërt 18%' },
  { key: 'K1', label: '[K1] TVSH 18%' },
  { key: '14', label: '[14] Furnizime të tatueshme me 8%' },
  { key: '18', label: '[18] Nota debitore e lëshuar / nota kreditore e pranuar 8%' },
  { key: '22', label: '[22] Fatura e pranuar për borxhin e keq 8%' },
  { key: '26', label: '[26] Rregullimet për rritje të TVSH-së 8%' },
  { key: 'K2', label: '[K2] TVSH 8%' },
  { key: '30', label: '[30] TVSH gjithsej' },
];

export const PURCHASE_COLUMNS: { key: PurchaseBox | 'K1' | 'K2' | '67'; label: string }[] = [
  { key: '31', label: '[31] Blerjet dhe importet pa TVSH' },
  { key: '32', label: '[32] Blerjet dhe importet investive pa TVSH' },
  { key: '33', label: '[33] Blerjet dhe importet me TVSH të pazbritshme' },
  { key: '34', label: '[34] Blerjet dhe importet investive me TVSH të pazbritshme' },
  { key: '35', label: '[35] Importet 18%' },
  { key: '39', label: '[39] Importet investive 18%' },
  { key: '43', label: '[43] Blerjet vendore 18%' },
  { key: '47', label: '[47] Blerjet investive vendore 18%' },
  { key: '53', label: '[53] Nota debitore e pranuar / nota kreditore e lëshuar 18%' },
  { key: '57', label: '[57] Fatura e lëshuar për borxhin e keq 18%' },
  { key: '61', label: '[61] Rregullimet për ulje të TVSH-së 18%' },
  { key: '65', label: '[65] E drejta e kreditimit për ngarkesë të kundërt 18%' },
  { key: 'K1', label: '[K1] TVSH 18%' },
  { key: '37', label: '[37] Importet 8%' },
  { key: '41', label: '[41] Importet investive 8%' },
  { key: '45', label: '[45] Blerjet vendore 8%' },
  { key: '49', label: '[49] Blerjet investive vendore 8%' },
  { key: '51', label: '[51] Kompensimi i fermerëve (8%)' },
  { key: '55', label: '[55] Nota debitore e pranuar / nota kreditore e lëshuar 8%' },
  { key: '59', label: '[59] Fatura e lëshuar për borxhin e keq 8%' },
  { key: '63', label: '[63] Rregullimet për ulje të TVSH-së 8%' },
  { key: 'K2', label: '[K2] TVSH 8%' },
  { key: '67', label: '[67] TVSH e zbritshme gjithsej' },
];

const SALES_18: SalesBox[] = ['12', '16', '20', '24', '28'];
const SALES_8: SalesBox[] = ['14', '18', '22', '26'];
const PURCHASE_18: PurchaseBox[] = ['35', '39', '43', '47', '53', '57', '61', '65'];
const PURCHASE_8: PurchaseBox[] = ['37', '41', '45', '49', '51', '55', '59', '63'];

/** Një rresht i lexuar nga baza: një rresht dokumenti (ose grup tatimi i kuponëve të një dite), me shenjë. */
export type EdiLine = {
  source: 'sales_invoice' | 'purchase_invoice' | 'sales_credit' | 'purchase_credit' | 'customs' | 'fiscal';
  docId: string;
  event: 'issued' | 'cancelled';
  sign: 1 | -1;
  bookDate: string;
  number: string;
  partnerName: string;
  partnerNui: string | null;
  partnerPersonalNumber: string | null;
  partnerVatNumber: string | null;
  partnerCountry: string;
  rate: number;
  exempt: boolean;
  deductible: boolean;
  net: string;
  accountCode: string | null;
  hasItem: boolean;
};

export type EdiRow = {
  book: 'sales' | 'purchase';
  date: string;
  number: string;
  partnerName: string;
  /** NUI/NF/NP ose kodi i veçantë i ATK-së (1 kuponët, 2 shërbime jashtë, 3 eksport, 8 import, 11 shpenzime jashtë, 0 libër i zbrazët) */
  nui: string;
  vatNumber: string;
  /** Lloji i dokumentit në Kontabilist (për shfaqje) */
  source: EdiLine['source'];
  docId: string;
  event: EdiLine['event'];
  boxes: Record<string, string>;
};

const isInvestment = (code: string | null) => !!code && code.startsWith('16');
const foreign = (l: EdiLine) => l.partnerCountry !== 'XK';

/** Kutia e librit për një rresht; `sign: -1` kur rreshti e zvogëlon kutinë (p.sh. nota kreditore pa TVSH). */
export type Placement = ({ book: 'sales'; box: SalesBox } | { book: 'purchase'; box: PurchaseBox }) & { sign?: -1 };

export function classify(l: EdiLine): Placement {
  const r = l.rate;
  switch (l.source) {
    case 'fiscal':
      return { book: 'sales', box: l.exempt ? '9' : r === 18 ? '12' : r === 8 ? '14' : '10c' };
    case 'sales_invoice':
      if (l.exempt) return { book: 'sales', box: '9' };
      if (r === 18) return { book: 'sales', box: '12' };
      if (r === 8) return { book: 'sales', box: '14' };
      // 0% jashtë Kosovës: mallrat (artikull stoku ose llogari 41xx) janë eksport, të tjerat shërbime jashtë.
      if (foreign(l)) return { book: 'sales', box: l.hasItem || (l.accountCode ?? '').startsWith('41') ? '11' : '10a' };
      return { book: 'sales', box: '10c' };
    case 'sales_credit':
      // Nota kreditore e lëshuar: në librin e blerjeve [53]/[55]; pjesa pa TVSH zbret nga kutia e shitjes.
      if (r === 18) return { book: 'purchase', box: '53' };
      if (r === 8) return { book: 'purchase', box: '55' };
      return { ...classify({ ...l, source: 'sales_invoice' }), sign: -1 };
    case 'purchase_credit':
      // Nota kreditore e pranuar: në librin e shitjeve [16]/[18] kur TVSH ishte zbritur; ndryshe ul blerjet.
      if (l.deductible && r === 18) return { book: 'sales', box: '16' };
      if (l.deductible && r === 8) return { book: 'sales', box: '18' };
      return { ...classify({ ...l, source: 'purchase_invoice' }), sign: -1 };
    case 'customs': {
      const inv = isInvestment(l.accountCode);
      if (!l.deductible) return { book: 'purchase', box: inv ? '34' : '33' };
      return { book: 'purchase', box: r === 18 ? (inv ? '39' : '35') : inv ? '41' : '37' };
    }
    case 'purchase_invoice': {
      const inv = isInvestment(l.accountCode);
      if (r === 0) return { book: 'purchase', box: inv ? '32' : '31' };
      if (!l.deductible) return { book: 'purchase', box: inv ? '34' : '33' };
      return { book: 'purchase', box: r === 18 ? (inv ? '47' : '43') : inv ? '49' : '45' };
    }
  }
}

const pct = (d: Decimal, rate: number) => d.times(rate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

function computeTotals(book: 'sales' | 'purchase', boxes: Record<string, Decimal>) {
  const g = (k: string) => boxes[k] ?? new Decimal(0);
  const sum = (ks: string[]) => ks.reduce((a, k) => a.plus(g(k)), new Decimal(0));
  if (book === 'sales') {
    boxes['10'] = sum(['10a', '10b', '10c']);
    boxes.K1 = pct(sum(SALES_18), 18);
    boxes.K2 = pct(sum(SALES_8), 8);
    boxes['30'] = boxes.K1.plus(boxes.K2);
  } else {
    boxes.K1 = pct(sum(PURCHASE_18), 18);
    boxes.K2 = pct(sum(PURCHASE_8), 8);
    boxes['67'] = boxes.K1.plus(boxes.K2);
  }
}

const fix = (b: Record<string, Decimal>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.toFixed(2)]));

/** Nga rreshtat e dokumenteve te rreshtat e librave (një për dokument dhe libër). */
export function buildBooks(lines: EdiLine[], periodEnd: string) {
  const rows = new Map<string, { row: Omit<EdiRow, 'boxes'>; boxes: Record<string, Decimal> }>();
  const warnings = new Set<string>();
  for (const l of lines) {
    const c = classify(l);
    const sign = l.sign * (c.sign ?? 1);
    const key = `${c.book}|${l.source}|${l.docId}|${l.event}`;
    let r = rows.get(key);
    if (!r) {
      let nui = l.partnerNui ?? l.partnerPersonalNumber ?? '';
      if (l.source === 'fiscal') nui = '1';
      else if (l.source === 'customs') nui = '8';
      else if (foreign(l) && c.book === 'purchase' && l.source === 'purchase_invoice') nui = '11';
      if (!nui && !foreign(l)) warnings.add(`${l.partnerName}: mungon NUI ose numri personal (fatura ${l.number}).`);
      r = {
        row: { book: c.book, date: l.bookDate, number: l.number, partnerName: l.partnerName, nui, vatNumber: l.partnerVatNumber ?? '', source: l.source, docId: l.docId, event: l.event },
        boxes: {},
      };
      rows.set(key, r);
    }
    r.boxes[c.box] = (r.boxes[c.box] ?? new Decimal(0)).plus(new Decimal(l.net).times(sign));
    // Shitjet jashtë: kodi 3 (eksport) ose 2 (shërbime jashtë) në vend të NUI-së
    if (c.book === 'sales' && (c.box === '11' || c.box === '10a') && l.source === 'sales_invoice') {
      r.row.nui = c.box === '11' ? '3' : r.row.nui === '3' ? '3' : '2';
    }
  }

  const out: EdiRow[] = [];
  for (const { row, boxes } of rows.values()) {
    computeTotals(row.book, boxes);
    if (Object.values(boxes).some((v) => v.isNeg())) {
      warnings.add(`${row.number}: shuma negative (anulim ose notë krediti). Kontrolloni nëse EDI i pranon, përndryshe deklarohen si rregullim.`);
    }
    out.push({ ...row, boxes: fix(boxes) });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));

  const finish = (book: 'sales' | 'purchase') => {
    const list = out.filter((r) => r.book === book);
    const totals: Record<string, Decimal> = {};
    for (const r of list) for (const [k, v] of Object.entries(r.boxes)) {
      if (['10', 'K1', 'K2', '30', '67'].includes(k)) continue;
      totals[k] = (totals[k] ?? new Decimal(0)).plus(v);
    }
    computeTotals(book, totals);
    // Libri i zbrazët: një rresht me kodin 0
    if (!list.length) {
      list.push({ book, date: periodEnd, number: '0', partnerName: 'Libër i zbrazët', nui: '0', vatNumber: '', source: book === 'sales' ? 'sales_invoice' : 'purchase_invoice', docId: '', event: 'issued', boxes: {} });
    }
    return { rows: list, totals: fix(totals) };
  };
  return { sales: finish('sales'), purchases: finish('purchase'), warnings: [...warnings] };
}

export type VatForm = {
  /** Kutitë [9]–[72] të formularit TV si tekst me dy decimale */
  boxes: Record<string, string>;
};

/**
 * Formulari TV nga totalet e librave. [68] teprica e bartur; [70] kërkesa për rimbursim (gjithë teprica kur kërkohet).
 */
export function buildForm(salesTotals: Record<string, string>, purchaseTotals: Record<string, string>, carriedIn: string, refundRequested: boolean): VatForm {
  const s = (k: string) => new Decimal(salesTotals[k] ?? 0);
  const p = (k: string) => new Decimal(purchaseTotals[k] ?? 0);
  const b: Record<string, Decimal> = {};
  b['9'] = s('9');
  b['10'] = s('10');
  b['11'] = s('11');
  for (const [base, vat] of [['12', '13'], ['16', '17'], ['20', '21'], ['24', '25'], ['28', '29']]) { b[base] = s(base); b[vat] = pct(s(base), 18); }
  for (const [base, vat] of [['14', '15'], ['18', '19'], ['22', '23'], ['26', '27']]) { b[base] = s(base); b[vat] = pct(s(base), 8); }
  b['30'] = ['13', '15', '17', '19', '21', '23', '25', '27', '29'].reduce((a, k) => a.plus(b[k]), new Decimal(0));
  for (const k of ['31', '32', '33', '34']) b[k] = p(k);
  for (const [base, vat] of [['35', '36'], ['39', '40'], ['43', '44'], ['47', '48'], ['53', '54'], ['57', '58'], ['61', '62'], ['65', '66']]) { b[base] = p(base); b[vat] = pct(p(base), 18); }
  for (const [base, vat] of [['37', '38'], ['41', '42'], ['45', '46'], ['49', '50'], ['51', '52'], ['55', '56'], ['59', '60'], ['63', '64']]) { b[base] = p(base); b[vat] = pct(p(base), 8); }
  b['67'] = ['36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56', '58', '60', '62', '64', '66'].reduce((a, k) => a.plus(b[k]), new Decimal(0));
  b['68'] = new Decimal(carriedIn);
  const diff = b['67'].plus(b['68']).minus(b['30']);
  b['69'] = diff.gt(0) ? diff : new Decimal(0);
  b['70'] = refundRequested ? b['69'] : new Decimal(0);
  b['71'] = b['69'].minus(b['70']);
  const pay = b['30'].minus(b['67']).minus(b['68']);
  b['72'] = pay.gt(0) ? pay : new Decimal(0);
  return { boxes: fix(b) };
}

/** Etiketat e kutive të formularit TV (për eksport). */
export const FORM_SECTIONS: { title: string; rows: [string, string, string?][] }[] = [
  {
    title: 'Furnizimet (shitjet)',
    rows: [
      ['Furnizime të liruara pa të drejtë kreditimi', '9'],
      ['Furnizime të liruara me të drejtë kreditimi', '10'],
      ['Eksportet', '11'],
      ['Furnizime të tatueshme 18%', '12', '13'],
      ['Furnizime të tatueshme 8%', '14', '15'],
      ['Nota debitore e lëshuar / nota kreditore e pranuar 18%', '16', '17'],
      ['Nota debitore e lëshuar / nota kreditore e pranuar 8%', '18', '19'],
      ['Fatura e pranuar për borxhin e keq 18%', '20', '21'],
      ['Fatura e pranuar për borxhin e keq 8%', '22', '23'],
      ['Rregullimet për rritje të TVSH-së 18%', '24', '25'],
      ['Rregullimet për rritje të TVSH-së 8%', '26', '27'],
      ['Blerjet me ngarkesë të kundërt 18%', '28', '29'],
      ['TVSH e llogaritur gjithsej', '', '30'],
    ],
  },
  {
    title: 'Blerjet dhe importet',
    rows: [
      ['Blerjet dhe importet pa TVSH', '31'],
      ['Blerjet dhe importet investive pa TVSH', '32'],
      ['Blerjet dhe importet me TVSH të pazbritshme', '33'],
      ['Blerjet dhe importet investive me TVSH të pazbritshme', '34'],
      ['Importet 18%', '35', '36'],
      ['Importet 8%', '37', '38'],
      ['Importet investive 18%', '39', '40'],
      ['Importet investive 8%', '41', '42'],
      ['Blerjet vendore 18%', '43', '44'],
      ['Blerjet vendore 8%', '45', '46'],
      ['Blerjet investive vendore 18%', '47', '48'],
      ['Blerjet investive vendore 8%', '49', '50'],
      ['Blerjet nga fermerët (kompensimi)', '51', '52'],
      ['Nota debitore e pranuar / nota kreditore e lëshuar 18%', '53', '54'],
      ['Nota debitore e pranuar / nota kreditore e lëshuar 8%', '55', '56'],
      ['Fatura e lëshuar për borxhin e keq 18%', '57', '58'],
      ['Fatura e lëshuar për borxhin e keq 8%', '59', '60'],
      ['Rregullimet për ulje të TVSH-së 18%', '61', '62'],
      ['Rregullimet për ulje të TVSH-së 8%', '63', '64'],
      ['E drejta e kreditimit për ngarkesë të kundërt 18%', '65', '66'],
      ['TVSH e zbritshme gjithsej', '', '67'],
    ],
  },
  {
    title: 'Llogaritja',
    rows: [
      ['Teprica e kreditit e bartur nga muaji i kaluar', '', '68'],
      ['Teprica e kreditit (67+68−30, kur është pozitive)', '', '69'],
      ['Kërkesa për rimbursim', '', '70'],
      ['Teprica që bartet në muajin pasues (69−70)', '', '71'],
      ['TVSH për pagesë (30−67−68, kur është pozitive)', '', '72'],
    ],
  },
];

/** Rreshtat e skedarit për EDI: koka në rreshtin e parë, një rresht për dokument, data dd.mm.yyyy. */
export function ediSheet(kind: 'sales' | 'purchase', rows: EdiRow[]) {
  const cols = kind === 'sales' ? SALES_COLUMNS : PURCHASE_COLUMNS;
  const header = ['Data', 'Numri i faturës', kind === 'sales' ? 'Emri i blerësit' : 'Emri i shitësit', kind === 'sales' ? 'NUI/NF' : 'NUI/NF/NP',
    kind === 'sales' ? 'Numri i TVSH-së i blerësit' : 'Numri i TVSH-së i shitësit', ...cols.map((c) => c.label)];
  const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  const body = rows.map((r) => [dmy(r.date), r.number, r.partnerName, r.nui, r.vatNumber, ...cols.map((c) => Number(r.boxes[c.key] ?? 0))] as (string | number)[]);
  return { header, body };
}
