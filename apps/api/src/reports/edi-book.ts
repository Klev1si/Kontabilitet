import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';

/**
 * Librat e TVSH-së sipas formatit të EDI-t të ATK-së.
 *
 * Burimi: udhëzuesit zyrtarë të ATK-së "Udhëzues për plotësimin e LIBRIT TË SHITJES me TVSH" (2024) dhe
 * "Udhëzues për plotësimin e LIBRIT TË BLERJES" (2017). Kolonat mbajnë numrat e fushave të deklaratës së TVSH-së.
 * Shablloni Excel ("Mostra") shkarkohet brenda EDI-t; renditja këtu ndjek udhëzuesit.
 *
 * Rregullat kryesore të ATK-së që zbatohen këtu:
 * - Faturat kreditore të LËSHUARA nga ne shkojnë te libri i BLERJEVE (kolonat 53/55), jo me minus te shitjet.
 * - Faturat kreditore të PRANUARA nga furnitorët shkojnë te libri i SHITJEVE (kolonat 16/18).
 * - Blerjet për investime (asete afatgjata, llogaritë 16xx–19xx) shkojnë te 47/49 (32 kur janë pa TVSH).
 * - K1, K2 dhe totali llogariten nga bazat me formulën e ATK-së (baza × 18% / 8%).
 */

export type EdiKind = 'sale' | 'purchase';

export type EdiColumn = { key: string; label: string; computed?: boolean };

export const SALE_COLUMNS: EdiColumn[] = [
  { key: '9', label: 'Shitjet e liruara pa të drejtë kreditimi' },
  { key: '10a', label: 'Shërbimet jashtë Kosovës' },
  { key: '10b', label: 'Shitjet vendore me ngarkesë të kundërt' },
  { key: '10c', label: 'Shitjet e tjera të liruara me të drejtë kreditimi' },
  { key: '10', label: 'Gjithsej të liruara me të drejtë kreditimi (10a+10b+10c)', computed: true },
  { key: '11', label: 'Eksportet' },
  { key: '12', label: 'Shitjet e tatueshme me 18%' },
  { key: '16', label: 'Notat debitore të lëshuara, notat kreditore të pranuara 18%' },
  { key: '20', label: 'Faturat e borxhit të keq të pranuara 18%' },
  { key: '24', label: 'Rregullimet për rritje të TVSH-së 18%' },
  { key: '28', label: 'Blerjet me ngarkesë të kundërt 18%' },
  { key: 'K1', label: 'TVSH 18% [(12+16+20+24+28)×18%]', computed: true },
  { key: '14', label: 'Shitjet e tatueshme me 8%' },
  { key: '18', label: 'Notat debitore të lëshuara, notat kreditore të pranuara 8%' },
  { key: '22', label: 'Faturat e borxhit të keq të pranuara 8%' },
  { key: '26', label: 'Rregullimet për rritje të TVSH-së 8%' },
  { key: 'K2', label: 'TVSH 8% [(14+18+22+26)×8%]', computed: true },
  { key: '30', label: 'TVSH gjithsej 18% dhe 8% (K1+K2)', computed: true },
];

export const PURCHASE_COLUMNS: EdiColumn[] = [
  { key: '31', label: 'Blerjet dhe importet pa TVSH' },
  { key: '32', label: 'Blerjet dhe importet investive pa TVSH' },
  { key: '33', label: 'Blerjet dhe importet me TVSH jo të zbritshme' },
  { key: '34', label: 'Blerjet dhe importet investive me TVSH jo të zbritshme' },
  { key: '35', label: 'Importet 18%' },
  { key: '37', label: 'Importet 8%' },
  { key: '39', label: 'Importet investive 18%' },
  { key: '41', label: 'Importet investive 8%' },
  { key: '43', label: 'Blerjet vendore 18%' },
  { key: '45', label: 'Blerjet vendore 8%' },
  { key: '47', label: 'Blerjet investive vendore 18%' },
  { key: '49', label: 'Blerjet investive vendore 8%' },
  { key: '51', label: 'Blerjet nga fermerët (skema e normës së sheshtë)' },
  { key: '53', label: 'Notat debitore të pranuara, notat kreditore të lëshuara 18%' },
  { key: '55', label: 'Notat debitore të pranuara, notat kreditore të lëshuara 8%' },
  { key: '57', label: 'Faturat e borxhit të keq të lëshuara 18%' },
  { key: '59', label: 'Faturat e borxhit të keq të lëshuara 8%' },
  { key: '61', label: 'Rregullimet për ulje të TVSH-së 18%' },
  { key: '63', label: 'Rregullimet për ulje të TVSH-së 8%' },
  { key: '65', label: 'E drejta e kreditimit për ngarkesën e kundërt 18%' },
  { key: 'K1', label: 'TVSH e zbritshme 18%', computed: true },
  { key: 'K2', label: 'TVSH e zbritshme 8%', computed: true },
  { key: '67', label: 'TVSH e zbritshme gjithsej (K1+K2)', computed: true },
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

/** Formati i numrave sipas udhëzuesve të ATK-së. */
export const NUMBER_RULES = {
  nui: /^81\d{7}$/,
  fiscal: /^6\d{8}$/,
  personal: /^\d{10}$/,
  code: /^[0-7]$/,
  vat: /^3\d{8}$/,
};

export function identifierWarnings(kind: EdiKind, id: string, vat: string): string[] {
  const w: string[] = [];
  if (!id) {
    if (kind === 'sale') w.push('Mungon NUI / Nr. fiskal i blerësit (i detyrueshëm në EDI)');
  } else if (!NUMBER_RULES.nui.test(id) && !NUMBER_RULES.fiscal.test(id) && !NUMBER_RULES.code.test(id)
    && !(kind === 'purchase' && NUMBER_RULES.personal.test(id))) {
    w.push(`NUI / Nr. fiskal "${id}" nuk ka formatin e EDI-t (9 shifra që fillojnë me 81 ose me 6)`);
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

/**
 * Skedari Excel për "Ngarko Librin" në EDI. Pa rresht totali (EDI i llogarit vetë).
 * Kur nuk ka asnjë faturë, del një rresht me kodin 0 ("libër pa transaksione").
 */
export async function ediXlsx(kind: EdiKind, to: string, rows: EdiRow[]): Promise<Buffer> {
  const cols = columnsFor(kind);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'KM Kontabiliteti';
  const ws = wb.addWorksheet(kind === 'sale' ? 'Libri i Shitjes' : 'Libri i Blerjes');
  const party = kind === 'sale' ? 'blerësit' : 'shitësit';
  const head = [
    'Nr.', 'Data', 'Numri i faturës', `Emri i ${party}`, 'NUI / NF', `Numri i TVSH-së i ${party}`,
    ...cols.map((c) => `[${c.key}]`),
  ];
  ws.addRow(head).font = { bold: true };
  const numStart = 7;
  const body = rows.length
    ? rows
    : [{ no: 1, date: to, number: '0', partnerName: 'Pa transaksione', partnerId: '0', partnerVatNumber: '', values: Object.fromEntries(cols.map((c) => [c.key, '0.00'])) }];
  for (const r of body) {
    const [y, m, d] = r.date.split('-').map(Number);
    ws.addRow([
      r.no, new Date(Date.UTC(y, m - 1, d)), r.number, r.partnerName, r.partnerId, r.partnerVatNumber,
      ...cols.map((c) => Number(r.values[c.key])),
    ]);
  }
  ws.getColumn(2).numFmt = 'dd.mm.yyyy';
  for (let i = 0; i < cols.length; i++) ws.getColumn(numStart + i).numFmt = '0.00';
  ws.getColumn(5).numFmt = '@';
  ws.getColumn(6).numFmt = '@';
  ws.columns.forEach((c, i) => { c.width = i < 6 ? [6, 12, 18, 32, 14, 16][i] : 12; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const ediFileName = (kind: EdiKind, from: string) =>
  `${kind === 'sale' ? 'Libri-i-Shitjes' : 'Libri-i-Blerjes'}-${from.slice(0, 7)}.xlsx`;
