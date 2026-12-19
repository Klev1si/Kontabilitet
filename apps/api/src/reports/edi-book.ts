import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { join } from 'node:path';

/**
 * Librat e TVSH-së sipas formatit të EDI-t të ATK-së.
 *
 * Burimi: shabllonet zyrtare të EDI-t "Libri-i-Shitjes-FINAL-MOSTRA.xlsx" dhe "Libri-i-Blerjes-FINAL-MOSTRA.xlsx"
 * (kopje te edi-templates/) dhe udhëzuesit e ATK-së "Udhëzues për plotësimin e LIBRIT TË SHITJES / BLERJES me TVSH".
 * Kolonat mbajnë numrat e kutive të deklaratës së TVSH-së, në renditjen e shabllonit.
 *
 * Rregullat kryesore të ATK-së që zbatohen këtu:
 * - Faturat kreditore të LËSHUARA nga ne shkojnë te libri i BLERJEVE (kolonat 53/55), jo me minus te shitjet.
 * - Faturat kreditore të PRANUARA nga furnitorët shkojnë te libri i SHITJEVE (kolonat 16/18).
 * - Blerjet për investime (asete afatgjata, llogaritë 16xx–19xx) shkojnë te 47/49 (32 kur janë pa TVSH).
 * - K1, K2 dhe totali llogariten nga bazat me formulën e ATK-së (baza × 18% / 8%).
 */

export type EdiKind = 'sale' | 'purchase';

export type EdiColumn = { key: string; label: string; computed?: boolean };

/** Renditja dhe titujt sipas "Libri-i-Shitjes-FINAL-MOSTRA.xlsx" (kolonat G–X). */
export const SALE_COLUMNS: EdiColumn[] = [
  { key: '9', label: 'Shitjet e liruara pa të drejtë kreditimi' },
  { key: '10a', label: 'Shitjet e shërbimeve jashtë vendit' },
  { key: '10b', label: 'Shitjet brenda vendit me ngarkesë të kundërt të TVSH-së' },
  { key: '10c', label: 'Shitjet tjera të liruara me të drejtë kreditimi' },
  { key: '10', label: 'Totali i shitjeve të liruara me të drejtë kreditimi', computed: true },
  { key: '11', label: 'Eksportet' },
  { key: '12', label: 'Shitjet e tatueshme 18%' },
  { key: '16', label: 'Nota debitore e lëshuar, nota kreditore e pranuar 18%' },
  { key: '20', label: 'Fatura e borxhit të keq e pranuar 18%' },
  { key: '24', label: 'Rregullimet për të rritur TVSH-në 18%' },
  { key: '28', label: 'Blerjet që i nënshtrohen ngarkesës së kundërt' },
  { key: 'K1', label: 'Totali i TVSH-së së llogaritur me normën 18%', computed: true },
  { key: '14', label: 'Shitjet e tatueshme 8%' },
  { key: '18', label: 'Nota debitore e lëshuar, nota kreditore e pranuar 8%' },
  { key: '22', label: 'Fatura e borxhit të keq e pranuar 8%' },
  { key: '26', label: 'Rregullimet për të rritur TVSH-në 8%' },
  { key: 'K2', label: 'Totali i TVSH-së së llogaritur me normën 8%', computed: true },
  { key: '30', label: 'Totali i TVSH-së së llogaritur me 18% dhe 8%', computed: true },
];

/**
 * Renditja dhe titujt sipas "Libri-i-Blerjes-FINAL-MOSTRA.xlsx" (kolonat G–AC): fillimisht kolonat pa TVSH,
 * pastaj të gjitha ato me 18% deri te K1, pastaj ato me 8% deri te K2.
 */
export const PURCHASE_COLUMNS: EdiColumn[] = [
  { key: '31', label: 'Blerjet dhe importet pa TVSH' },
  { key: '32', label: 'Blerjet dhe importet investive pa TVSH' },
  { key: '33', label: 'Blerjet dhe importet me TVSH jo të zbritshme' },
  { key: '34', label: 'Blerjet dhe importet investive me TVSH jo të zbritshme' },
  { key: '35', label: 'Importet 18%' },
  { key: '39', label: 'Importet investive 18%' },
  { key: '43', label: 'Blerjet vendore 18%' },
  { key: '47', label: 'Blerjet investive vendore 18%' },
  { key: '53', label: 'Nota debitore e pranuar, nota kreditore e lëshuar 18%' },
  { key: '57', label: 'Fatura e borxhit të keq e lëshuar 18%' },
  { key: '61', label: 'Rregullimet për të ulur TVSH-në për pagesë 18%' },
  { key: '65', label: 'E drejta e kreditimit të TVSH-së në lidhje me ngarkesën e kundërt' },
  { key: 'K1', label: 'Totali i TVSH-së së zbritshme me 18%', computed: true },
  { key: '37', label: 'Importet 8%' },
  { key: '41', label: 'Importet investive 8%' },
  { key: '45', label: 'Blerjet vendore 8%' },
  { key: '49', label: 'Blerjet investive vendore 8%' },
  { key: '51', label: 'Blerjet nga fermerët (norma e sheshtë)' },
  { key: '55', label: 'Nota debitore e pranuar, nota kreditore e lëshuar 8%' },
  { key: '59', label: 'Fatura e borxhit të keq e lëshuar 8%' },
  { key: '63', label: 'Rregullimet për të ulur TVSH-në për pagesë 8%' },
  { key: 'K2', label: 'Totali i TVSH-së së zbritshme me 8%', computed: true },
  { key: '67', label: 'Totali i TVSH-së së zbritshme me 18% dhe 8%', computed: true },
];

export const columnsFor = (kind: EdiKind) => (kind === 'sale' ? SALE_COLUMNS : PURCHASE_COLUMNS);

/** Një rresht faturë × normë × lloj, siç vjen nga baza. */
export type SourceLine = {
  invoiceId: string;
  invoiceKind: EdiKind;
  isCreditNote: boolean;
  date: string;
  number: string | null;
  originalNumber: string | null;
  partnerName: string;
  partnerNui: string | null;
  partnerVatNumber: string | null;
  vatRate: number;
  ediZeroCode: string | null;
  investment: boolean;
  net: string;
  vat: string;
};

export type EdiRow = {
  no: number;
  invoiceId: string;
  date: string;
  number: string;
  originalNumber: string | null;
  isCreditNote: boolean;
  partnerName: string;
  partnerId: string;
  partnerVatNumber: string;
  values: Record<string, string>;
  bookedVat: string;
  warnings: string[];
};

/** Në cilin libër dhe kolonë shkon një rresht burimor. Kthen null kur nuk ka vend te ky libër. */
function placement(l: SourceLine): { book: EdiKind; column: string; sign: 1 | -1 } | null {
  const r = l.vatRate;
  if (l.invoiceKind === 'sale' && !l.isCreditNote) {
    if (r === 18) return { book: 'sale', column: '12', sign: 1 };
    if (r === 8) return { book: 'sale', column: '14', sign: 1 };
    return { book: 'sale', column: l.ediZeroCode ?? '9', sign: 1 };
  }
  if (l.invoiceKind === 'sale' && l.isCreditNote) {
    if (r === 18) return { book: 'purchase', column: '53', sign: 1 };
    if (r === 8) return { book: 'purchase', column: '55', sign: 1 };
    // Kreditore për shitje pa TVSH: zvogëlon kolonën e shitjes së liruar
    return { book: 'sale', column: l.ediZeroCode ?? '9', sign: -1 };
  }
  if (l.invoiceKind === 'purchase' && !l.isCreditNote) {
    if (r === 18) return { book: 'purchase', column: l.investment ? '47' : '43', sign: 1 };
    if (r === 8) return { book: 'purchase', column: l.investment ? '49' : '45', sign: 1 };
    return { book: 'purchase', column: l.investment ? '32' : '31', sign: 1 };
  }
  // Kreditore e pranuar nga furnitori
  if (r === 18) return { book: 'sale', column: '16', sign: 1 };
  if (r === 8) return { book: 'sale', column: '18', sign: 1 };
  return { book: 'purchase', column: l.investment ? '32' : '31', sign: -1 };
}

const D = (v: Decimal.Value) => new Decimal(v);
const r2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * Kolona "Numri Fiskal" sipas udhëzuesve të ATK-së: NUI 81xxxxxxx (ARBK), numër fiskal 6xxxxxxxx (ATK),
 * te blerjet edhe numri personal 10 shifror që fillon me 1 ose 2. Kodet speciale: shitjet 1–7, blerjet 8–11;
 * 0 vetëm për librin pa transaksione.
 */
export const NUMBER_RULES = {
  nui: /^81\d{7}$/,
  fiscal: /^6\d{8}$/,
  personal: /^[12]\d{9}$/,
  saleCode: /^[1-7]$/,
  purchaseCode: /^(8|9|10|11)$/,
  vat: /^3\d{8}$/,
};

export function identifierWarnings(kind: EdiKind, id: string, vat: string): string[] {
  const w: string[] = [];
  const ok = NUMBER_RULES.nui.test(id) || NUMBER_RULES.fiscal.test(id)
    || (kind === 'sale' ? NUMBER_RULES.saleCode.test(id) : NUMBER_RULES.personal.test(id) || NUMBER_RULES.purchaseCode.test(id));
  if (!id) {
    w.push(`Mungon numri fiskal / NUI i ${kind === 'sale' ? 'blerësit' : 'shitësit'} (i detyrueshëm në EDI)`);
  } else if (!ok) {
    w.push(kind === 'sale'
      ? `Numri "${id}" nuk ka formatin e EDI-t (9 shifra që fillojnë me 81 ose me 6, ose kodet 1–7)`
      : `Numri "${id}" nuk ka formatin e EDI-t (9 shifra që fillojnë me 81 ose me 6, numër personal 10 shifror që fillon me 1 ose 2, ose kodet 8–11)`);
  }
  if (vat && !NUMBER_RULES.vat.test(vat)) w.push(`Nr. TVSH "${vat}" nuk ka formatin e EDI-t (9 shifra që fillojnë me 3)`);
  return w;
}

function computeTotals(kind: EdiKind, v: Record<string, Decimal>) {
  const g = (k: string) => v[k] ?? D(0);
  if (kind === 'sale') {
    v['10'] = g('10a').plus(g('10b')).plus(g('10c'));
    v.K1 = r2(g('12').plus(g('16')).plus(g('20')).plus(g('24')).plus(g('28')).times('0.18'));
    v.K2 = r2(g('14').plus(g('18')).plus(g('22')).plus(g('26')).times('0.08'));
    v['30'] = v.K1.plus(v.K2);
  } else {
    v.K1 = r2(['35', '39', '43', '47', '53', '57', '61', '65'].reduce((s, k) => s.plus(g(k)), D(0)).times('0.18'));
    v.K2 = r2(['37', '41', '45', '49', '51', '55', '59', '63'].reduce((s, k) => s.plus(g(k)), D(0)).times('0.08'));
    v['67'] = v.K1.plus(v.K2);
  }
}

export const vatTotalKey = (kind: EdiKind) => (kind === 'sale' ? '30' : '67');

/** Ndërton rreshtat e një libri nga rreshtat burimorë (të të dy llojeve të faturave). */
export function buildEdiBook(kind: EdiKind, lines: SourceLine[]) {
  const cols = columnsFor(kind);
  const byInvoice = new Map<string, { head: SourceLine; values: Record<string, Decimal>; booked: Decimal }>();
  for (const l of lines) {
    const p = placement(l);
    if (!p || p.book !== kind) continue;
    let e = byInvoice.get(l.invoiceId);
    if (!e) byInvoice.set(l.invoiceId, (e = { head: l, values: {}, booked: D(0) }));
    e.values[p.column] = (e.values[p.column] ?? D(0)).plus(D(l.net).times(p.sign));
    e.booked = e.booked.plus(D(l.vat).times(p.sign));
  }
  const totals: Record<string, Decimal> = {};
  let bookedTotal = D(0);
  const rows: EdiRow[] = [...byInvoice.values()]
    .sort((a, b) => a.head.date.localeCompare(b.head.date) || (a.head.number ?? '').localeCompare(b.head.number ?? ''))
    .map((e, i) => {
      computeTotals(kind, e.values);
      for (const [k, v] of Object.entries(e.values)) totals[k] = (totals[k] ?? D(0)).plus(v);
      bookedTotal = bookedTotal.plus(e.booked);
      const h = e.head;
      let partnerId = (h.partnerNui ?? '').trim();
      // Kodet speciale të ATK-së kur blerësi i huaj nuk ka NUI
      if (!partnerId && kind === 'sale') {
        const used = Object.keys(e.values).filter((k) => !cols.find((c) => c.key === k)?.computed && !e.values[k].isZero());
        if (used.length && used.every((k) => k === '11')) partnerId = '3';
        else if (used.length && used.every((k) => k === '10a')) partnerId = '2';
      }
      const vatNo = (h.partnerVatNumber ?? '').trim();
      const warnings = identifierWarnings(kind, partnerId, vatNo);
      const vatKey = vatTotalKey(kind);
      const diff = e.values[vatKey].minus(e.booked);
      if (!diff.isZero()) {
        warnings.push(`TVSH sipas formulës së EDI-t (${e.values[vatKey].toFixed(2)}) ndryshon nga TVSH e faturës (${e.booked.toFixed(2)}) për shkak të rrumbullakimit për rresht`);
      }
      return {
        no: i + 1,
        invoiceId: h.invoiceId,
        date: h.date,
        number: h.number ?? '',
        originalNumber: h.originalNumber,
        isCreditNote: h.isCreditNote,
        partnerName: h.partnerName,
        partnerId,
        partnerVatNumber: vatNo,
        values: Object.fromEntries(cols.map((c) => [c.key, (e.values[c.key] ?? D(0)).toFixed(2)])),
        bookedVat: e.booked.toFixed(2),
        warnings,
      };
    });
  return {
    columns: cols,
    rows,
    totals: Object.fromEntries(cols.map((c) => [c.key, (totals[c.key] ?? D(0)).toFixed(2)])),
    bookedVat: bookedTotal.toFixed(2),
  };
}

const TEMPLATE_DIR = join(__dirname, 'edi-templates');
const templateFile = (kind: EdiKind) => join(TEMPLATE_DIR, kind === 'sale' ? 'libri-i-shitjes.xlsx' : 'libri-i-blerjes.xlsx');

/** Rreshti i parë i të dhënave në shabllonet e ATK-së (1–3 janë titujt dhe numrat e kutive). */
const FIRST_ROW = 4;
const FIRST_AMOUNT_COL = 7; // G

/** Formulat e kolonave të llogaritura, si në shabllonin e ATK-së. */
function formulaFor(kind: EdiKind, key: string, r: number, col: (k: string) => string): string | null {
  const sum = (ks: string[]) => ks.map((k) => `${col(k)}${r}`).join('+');
  if (kind === 'sale') {
    if (key === '10') return sum(['10a', '10b', '10c']);
    if (key === 'K1') return `(${sum(['12', '16', '20', '24', '28'])})*18%`;
    if (key === 'K2') return `(${sum(['14', '18', '22', '26'])})*8%`;
    if (key === '30') return `${col('K1')}${r}+${col('K2')}${r}`;
  } else {
    if (key === 'K1') return `(${sum(['35', '39', '43', '47', '53', '57', '61', '65'])})*18%`;
    if (key === 'K2') return `(${sum(['37', '41', '45', '49', '51', '55', '59', '63'])})*8%`;
    if (key === '67') return `${col('K1')}${r}+${col('K2')}${r}`;
  }
  return null;
}

/**
 * Skedari Excel për "Ngarko Librin" në EDI, i ndërtuar mbi shabllonin zyrtar të ATK-së ("FINAL MOSTRA"):
 * titujt në rreshtat 1–3 mbeten siç janë, të dhënat nisin te rreshti 4 dhe kolonat e llogaritura kanë
 * formulat e shabllonit. Kur nuk ka asnjë faturë, del një rresht me kodin 0 ("libër pa transaksione").
 */
export async function ediXlsx(kind: EdiKind, to: string, rows: Pick<EdiRow, 'no' | 'date' | 'number' | 'partnerName' | 'partnerId' | 'partnerVatNumber' | 'values'>[]): Promise<Buffer> {
  const cols = columnsFor(kind);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templateFile(kind));
  const ws = wb.worksheets[0];
  // Kontroll: numrat e kutive në rreshtin 3 duhet të përputhen me renditjen tonë
  cols.forEach((c, i) => {
    const box = String(ws.getRow(3).getCell(FIRST_AMOUNT_COL + i).value ?? '').trim();
    if (!box.startsWith(`[${c.key}]`)) throw new Error(`Shablloni i EDI-t: kolona ${FIRST_AMOUNT_COL + i} është ${box}, pritej [${c.key}]`);
  });
  // Hiq rreshtat bosh me formula të shabllonit; shkruajmë vetëm rreshtat tanë
  if (ws.rowCount >= FIRST_ROW) ws.spliceRows(FIRST_ROW, ws.rowCount - FIRST_ROW + 1);
  const letter = (i: number) => ws.getColumn(FIRST_AMOUNT_COL + i).letter;
  const colOf = (k: string) => letter(cols.findIndex((c) => c.key === k));

  const body = rows.length
    ? rows
    : [{ no: 1, date: to, number: '0', partnerName: 'Pa transaksione', partnerId: '0', partnerVatNumber: '', values: Object.fromEntries(cols.map((c) => [c.key, '0.00'])) }];
  body.forEach((r, i) => {
    const n = FIRST_ROW + i;
    const row = ws.getRow(n);
    const [y, m, d] = r.date.split('-').map(Number);
    row.getCell(1).value = r.no;
    row.getCell(2).value = new Date(Date.UTC(y, m - 1, d));
    row.getCell(2).numFmt = 'dd.mm.yyyy';
    row.getCell(3).value = r.number;
    row.getCell(4).value = r.partnerName;
    row.getCell(5).value = r.partnerId;
    row.getCell(5).numFmt = '@';
    row.getCell(6).value = r.partnerVatNumber || null;
    row.getCell(6).numFmt = '@';
    cols.forEach((c, j) => {
      const cell = row.getCell(FIRST_AMOUNT_COL + j);
      const v = Number(r.values[c.key] ?? 0);
      const f = formulaFor(kind, c.key, n, colOf);
      cell.value = f ? { formula: f, result: v } : v === 0 ? null : v;
      cell.numFmt = '0.00';
    });
    row.commit();
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const ediFileName = (kind: EdiKind, from: string) =>
  `${kind === 'sale' ? 'Libri-i-Shitjes' : 'Libri-i-Blerjes'}-${from.slice(0, 7)}.xlsx`;
