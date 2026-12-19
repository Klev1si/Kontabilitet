import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';

/*
 * Leximi i ekstrakteve bankare: CSV, Excel (.xlsx) dhe MT940 (SWIFT).
 *
 * Bankat në Kosovë (ProCredit, Raiffeisen, TEB, NLB, BKT, Ekonomike, IBK, BPB) i nxjerrin ekstraktet
 * nga e-banking me kolona të ndryshme dhe në shqip, anglisht ose serbisht. Prandaj kolonat gjenden
 * sipas emrave të tyre (shih SYNONYMS); kur nuk gjenden, përdoruesi i zgjedh vetë në ekranin e importit.
 */

export type Cell = string | number | Date | null;
export type Field =
  | 'date' | 'valueDate' | 'description' | 'counterparty' | 'counterpartyAccount' | 'reference'
  | 'debit' | 'credit' | 'amount' | 'direction' | 'balance';

export type Mapping = {
  /** Rreshti i titujve në tabelë (nga 0) */
  headerRow: number;
  /** Kolona (nga 0) për çdo fushë; përshkrimi mund të bashkojë disa kolona */
  columns: Partial<Record<Exclude<Field, 'description'>, number>> & { description?: number[] };
  dateOrder: 'dmy' | 'mdy' | 'ymd';
  decimal: ',' | '.';
};

export type ParsedLine = {
  date: string;
  valueDate?: string;
  description: string;
  counterparty?: string;
  counterpartyAccount?: string;
  reference?: string;
  /** Me shenjë: + hyrje, − dalje; dy decimale */
  amount: string;
  balance?: string;
  /** Rreshti në skedar (nga 1), për mesazhet */
  sourceRow: number;
};

export type ParseResult = {
  format: 'csv' | 'xlsx' | 'mt940';
  /** Vetëm për CSV/Excel: titujt dhe disa rreshta për zgjedhjen e kolonave */
  headers: string[];
  sample: string[][];
  mapping?: Mapping;
  lines: ParsedLine[];
  skipped: { row: number; reason: string }[];
  openingBalance?: string;
  closingBalance?: string;
  warnings: string[];
};

// ---------- Kolonat ----------

const SYNONYMS: [Field, string[]][] = [
  // Më specifiket para më të përgjithshmeve ("data e valutës" para "data").
  ['valueDate', ['data e valutes', 'data valutes', 'value date', 'valuta', 'datum valute', 'valutni datum', 'data e vlerës']],
  ['counterpartyAccount', ['iban', 'llogaria e pales', 'llogaria e perfituesit', 'llogaria e paguesit', 'xhirollogaria', 'llogaria e urdheruesit',
    'counterparty account', 'beneficiary account', 'account number', 'racun', 'broj racuna', 'llogaria']],
  ['counterparty', ['emri i pales', 'pala', 'perfituesi', 'urdheruesi', 'paguesi', 'marresi', 'debitori', 'kreditori', 'partneri', 'klienti',
    'beneficiary', 'counterparty', 'payer', 'payee', 'ordering party', 'naziv', 'primalac', 'platilac', 'emri']],
  ['reference', ['referenca', 'nr. ref', 'nr ref', 'numri i references', 'nr. i transaksionit', 'numri i transaksionit', 'id e transaksionit',
    'transaction id', 'transaction reference', 'reference', 'ref', 'poziv na broj', 'broj naloga', 'nr. dokumentit', 'nr i dokumentit', 'dokumenti']],
  ['balance', ['bilanci', 'saldo', 'gjendja', 'balance', 'stanje', 'running balance', 'bilanci pas transaksionit']],
  ['direction', ['d/k', 'd/c', 'db/cr', 'debit/credit', 'debi/kredi', 'lloji i transaksionit', 'tipi']],
  ['debit', ['debi', 'debit', 'dalje', 'daljet', 'terheqje', 'terheqjet', 'shuma debi', 'pagesat', 'isplata', 'duguje', 'withdrawal', 'withdrawals',
    'outflow', 'money out', 'ngarkim']],
  ['credit', ['kredi', 'credit', 'hyrje', 'hyrjet', 'depozite', 'depozitat', 'shuma kredi', 'uplata', 'potrazuje', 'deposit', 'deposits', 'inflow', 'money in']],
  ['amount', ['shuma', 'amount', 'iznos', 'vlera', 'shuma e transaksionit', 'transaction amount', 'shuma ne eur']],
  ['description', ['pershkrimi', 'pershkrim', 'pershkrimi i transaksionit', 'qellimi', 'qellimi i pageses', 'detajet', 'detaje', 'informata',
    'description', 'details', 'narrative', 'purpose', 'remittance information', 'opis', 'svrha', 'svrha placanja', 'shpjegimi', 'arsyeja']],
  ['date', ['data', 'date', 'data e transaksionit', 'data e regjistrimit', 'data e kontabilizimit', 'data e postimit', 'data e procesimit',
    'booking date', 'transaction date', 'posting date', 'datum', 'datum knjizenja', 'datum transakcije']],
];

/** Teksti pa shenja diakritike, me shkronja të vogla dhe hapësira të njëtrajtshme. */
export function norm(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .replace(/[:*]+$/g, '')
    .trim();
}

function fieldOf(header: string): { field: Field; exact: boolean } | undefined {
  const h = norm(header).replace(/\s*\((eur|€)\)\s*$/, '').replace(/\s+(eur|€)$/, '');
  if (!h) return undefined;
  for (const [field, words] of SYNONYMS) if (words.includes(h)) return { field, exact: true };
  for (const [field, words] of SYNONYMS) {
    if (words.some((w) => w.length >= 4 && (h.startsWith(w + ' ') || h.endsWith(' ' + w) || h.includes(' ' + w + ' ')))) return { field, exact: false };
  }
  return undefined;
}

/** Gjen rreshtin e titujve dhe kolonat. Kthen undefined kur nuk ka as datë as shumë. */
export function detectMapping(table: Cell[][]): Mapping | undefined {
  let best: { row: number; columns: Mapping['columns']; score: number } | undefined;
  for (let r = 0; r < Math.min(table.length, 40); r++) {
    const columns: Mapping['columns'] = {};
    let score = 0;
    table[r].forEach((cell, c) => {
      if (typeof cell !== 'string') return;
      const f = fieldOf(cell);
      if (!f) return;
      if (f.field === 'description') {
        (columns.description ??= []).push(c);
        score += 1;
      } else if (columns[f.field] === undefined) {
        columns[f.field] = c;
        score += f.exact ? 2 : 1;
      }
    });
    const hasAmount = columns.amount !== undefined || columns.debit !== undefined || columns.credit !== undefined;
    if (columns.date === undefined && columns.valueDate !== undefined) {
      columns.date = columns.valueDate;
      delete columns.valueDate;
    }
    if (columns.date === undefined || !hasAmount) continue;
    if (!best || score > best.score) best = { row: r, columns, score };
  }
  if (!best) return undefined;
  const rows = table.slice(best.row + 1);
  const c = best.columns;
  const amountCols = [c.amount, c.debit, c.credit, c.balance].filter((x): x is number => x !== undefined);
  return {
    headerRow: best.row,
    columns: c,
    dateOrder: detectDateOrder(rows.map((r) => r[c.date!])),
    decimal: detectDecimal(rows.flatMap((r) => amountCols.map((i) => r[i]))),
  };
}

// ---------- Numrat dhe datat ----------

/** Ndarësi dhjetor i skedarit: "1.234,56" / "12,50" → ','; përndryshe '.'. */
export function detectDecimal(cells: Cell[]): ',' | '.' {
  let comma = 0;
  let dot = 0;
  for (const v of cells) {
    if (typeof v !== 'string') continue;
    const s = v.replace(/[^\d.,]/g, '');
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot && /,\d{1,2}$/.test(s)) comma++;
    else if (lastDot > lastComma && /\.\d{1,2}$/.test(s)) dot++;
  }
  return comma > dot ? ',' : '.';
}

export function parseAmount(v: Cell, decimal: ',' | '.'): Decimal | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? new Decimal(v).toDecimalPlaces(2) : undefined;
  if (v instanceof Date) return undefined;
  let s = v.trim().replace(/\s|\u00a0|€|eur/gi, '');
  if (!s || s === '-') return undefined;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (decimal === ',') s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  const d = new Decimal(s).toDecimalPlaces(2);
  return neg ? d.neg() : d;
}

const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export function detectDateOrder(cells: Cell[]): Mapping['dateOrder'] {
  let firstOver12 = 0;
  let secondOver12 = 0;
  for (const v of cells) {
    if (typeof v !== 'string') continue;
    const s = v.trim();
    if (/^\d{4}[-./]\d{1,2}[-./]\d{1,2}/.test(s)) return 'ymd';
    const m = /^(\d{1,2})[-./](\d{1,2})[-./]\d{2,4}/.exec(s);
    if (!m) continue;
    if (Number(m[1]) > 12) firstOver12++;
    if (Number(m[2]) > 12) secondOver12++;
  }
  // Në Kosovë dita shkruhet e para; muaji i pari vetëm kur skedari e tregon qartë.
  return secondOver12 > 0 && firstOver12 === 0 ? 'mdy' : 'dmy';
}

export function parseDate(v: Cell, order: Mapping['dateOrder']): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return undefined;
    return iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === 'number') {
    // Numër serial i Excel-it (ditët nga 30.12.1899)
    if (v < 20000 || v > 80000) return undefined;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = v.trim();
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:$|[\sT])/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})\.?(?:$|\s)/.exec(s);
  if (m) return order === 'mdy' ? iso(+m[3], +m[1], +m[2]) : iso(+m[3], +m[2], +m[1]);
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  return undefined;
}

const text = (v: Cell | undefined) => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, ' ').trim();
};

// ---------- Tabelat (CSV/Excel) ----------

/** Rreshtat e tabelës sipas zgjedhjes së kolonave. Rreshtat pa datë ose pa shumë (titujt, totalet) kapërcehen. */
export function linesFromTable(table: Cell[][], mapping: Mapping) {
  const c = mapping.columns;
  const lines: ParsedLine[] = [];
  const skipped: { row: number; reason: string }[] = [];
  for (let r = mapping.headerRow + 1; r < table.length; r++) {
    const row = table[r];
    if (!row || row.every((x) => text(x) === '')) continue;
    const get = (i: number | undefined) => (i === undefined ? null : row[i] ?? null);
    const date = parseDate(get(c.date), mapping.dateOrder);
    let amount: Decimal | undefined;
    if (c.debit !== undefined || c.credit !== undefined) {
      const d = parseAmount(get(c.debit), mapping.decimal);
      const k = parseAmount(get(c.credit), mapping.decimal);
      if (d !== undefined || k !== undefined) amount = (k?.abs() ?? new Decimal(0)).minus(d?.abs() ?? 0);
    }
    if ((amount === undefined || amount.isZero()) && c.amount !== undefined) {
      amount = parseAmount(get(c.amount), mapping.decimal);
      const dir = norm(text(get(c.direction)));
      if (amount && dir) {
        if (/^(d|db|dr|debi|debit|dalje|terheqje)\b/.test(dir)) amount = amount.abs().neg();
        else if (/^(k|c|cr|kr|kredi|credit|hyrje)\b/.test(dir)) amount = amount.abs();
      }
    }
    if (!date) {
      // Rreshtat e titujve të përsëritur, totalet dhe bilanci fillestar nuk janë transaksione.
      if (amount && !amount.isZero() && text(get(c.date))) skipped.push({ row: r + 1, reason: `Data "${text(get(c.date))}" nuk lexohet` });
      continue;
    }
    if (!amount || amount.isZero()) {
      skipped.push({ row: r + 1, reason: 'Pa shumë' });
      continue;
    }
    const balance = parseAmount(get(c.balance), mapping.decimal);
    const description = (c.description ?? []).map((i) => text(get(i))).filter(Boolean);
    lines.push({
      date,
      valueDate: parseDate(get(c.valueDate), mapping.dateOrder),
      description: [...new Set(description)].join(' · ').slice(0, 1000),
      counterparty: text(get(c.counterparty)).slice(0, 300) || undefined,
      counterpartyAccount: text(get(c.counterpartyAccount)).replace(/\s/g, '').slice(0, 64) || undefined,
      reference: text(get(c.reference)).slice(0, 200) || undefined,
      amount: amount.toFixed(2),
      balance: balance?.toFixed(2),
      sourceRow: r + 1,
    });
  }
  return { lines, skipped };
}

/** Rendit rreshtat sipas datës (disa banka i nxjerrin nga më i riu) dhe nxjerr bilancin fillestar/përfundimtar. */
function finishTabular(lines: ParsedLine[]) {
  if (lines.length > 1 && lines[0].date > lines[lines.length - 1].date) lines.reverse();
  const first = lines[0];
  const last = lines[lines.length - 1];
  const withBalance = lines.every((l) => l.balance !== undefined);
  const warnings: string[] = [];
  let openingBalance: string | undefined;
  let closingBalance: string | undefined;
  if (withBalance && first && last) {
    openingBalance = new Decimal(first.balance!).minus(first.amount).toFixed(2);
    closingBalance = last.balance;
    const sum = lines.reduce((s, l) => s.plus(l.amount), new Decimal(openingBalance));
    if (!sum.eq(closingBalance!)) {
      warnings.push(`Shuma e lëvizjeve nuk përputhet me bilancin e ekstraktit (${sum.toFixed(2)} ≠ ${closingBalance}). Kontrollo kolonat.`);
      openingBalance = closingBalance = undefined;
    }
  }
  return { openingBalance, closingBalance, warnings };
}

export function parseCsvText(content: string): Cell[][] {
  const firstLines = content.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  const delimiter = [';', ',', '\t', '|']
    .map((d) => ({ d, n: firstLines.map((l) => splitCsvLine(l, d).length) }))
    .map(({ d, n }) => ({ d, score: n.filter((x) => x > 1).length * 10 + Math.max(0, ...n) }))
    .sort((a, b) => b.score - a.score)[0].d;
  const rows: Cell[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (quoted) {
      if (ch === '"' && content[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row.map((x) => x.trim()));
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row.map((x) => x.trim())); }
  return rows;
}

function splitCsvLine(line: string, d: string) {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === d && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export async function parseXlsx(buf: Buffer): Promise<Cell[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  // Fleta me më shumë rreshta (disa banka shtojnë fletë me përmbledhje).
  const sheet = [...wb.worksheets].sort((a, b) => b.actualRowCount - a.actualRowCount)[0];
  if (!sheet) return [];
  if (sheet.rowCount > 20000 || sheet.columnCount > 100 || sheet.rowCount * sheet.columnCount > 500000) throw new Error('Skedari është shumë i madh');
  const rows: Cell[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: Cell[] = [];
    for (let c = 1; c <= Math.max(sheet.columnCount, row.cellCount); c++) cells.push(cellValue(row.getCell(c).value));
    rows.push(cells);
  }
  return rows;
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || v instanceof Date) return v;
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return null;
  }
  return String(v);
}

// ---------- MT940 ----------

/** MT940: :60F: bilanci fillestar, :61: lëvizja, :86: përshkrimi, :62F: bilanci përfundimtar. */
export function parseMt940(content: string): Omit<ParseResult, 'format' | 'headers' | 'sample'> {
  const lines: ParsedLine[] = [];
  const skipped: { row: number; reason: string }[] = [];
  const warnings: string[] = [];
  const tags: { tag: string; value: string; row: number }[] = [];
  content.split(/\r?\n/).forEach((raw, i) => {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(raw);
    if (m) tags.push({ tag: m[1], value: m[2], row: i + 1 });
    else if (tags.length && raw.trim() !== '-' && !raw.startsWith('{') && raw.trim()) tags[tags.length - 1].value += '\n' + raw;
  });
  const balance = (v: string) => {
    const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)/.exec(v.trim());
    if (!m) return undefined;
    const d = new Decimal(m[4].replace(',', '.'));
    return (m[1] === 'D' ? d.neg() : d).toFixed(2);
  };
  let opening: string | undefined;
  let closing: string | undefined;
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (t.tag === '60F' || t.tag === '60M') opening ??= balance(t.value);
    if (t.tag === '62F' || t.tag === '62M') closing = balance(t.value);
    if (t.tag !== '61') continue;
    const first = t.value.split('\n')[0];
    const m = /^(\d{2})(\d{2})(\d{2})(\d{4})?(R?[DC])[A-Z]?([\d,]+)[A-Z]([A-Z0-9]{3})?(.*)$/.exec(first);
    if (!m) {
      skipped.push({ row: t.row, reason: 'Rreshti :61: nuk lexohet' });
      continue;
    }
    const date = iso(2000 + +m[1], +m[2], +m[3]);
    if (!date) {
      skipped.push({ row: t.row, reason: 'Data e pavlefshme' });
      continue;
    }
    const valueDate = date;
    let amount = new Decimal(m[6].replace(',', '.'));
    // D = debitim (dalje); RC = storno e kreditimit (dalje); C/RD = hyrje
    if (m[5] === 'D' || m[5] === 'RC') amount = amount.neg();
    const [ownRef, bankRef] = m[8].split('//');
    const extra = t.value.split('\n').slice(1).join(' ');
    const info = tags[i + 1]?.tag === '86' ? tags[i + 1].value.replace(/\n/g, '') : '';
    const structured = parse86(info);
    lines.push({
      date,
      valueDate,
      description: (structured.purpose || info || extra).replace(/\s+/g, ' ').trim().slice(0, 1000),
      counterparty: structured.name,
      counterpartyAccount: structured.account,
      reference: (ownRef && ownRef !== 'NONREF' ? ownRef : bankRef)?.trim() || undefined,
      amount: amount.toFixed(2),
      sourceRow: t.row,
    });
  }
  if (opening && closing) {
    const sum = lines.reduce((s, l) => s.plus(l.amount), new Decimal(opening));
    if (!sum.eq(closing)) warnings.push(`Lëvizjet nuk përputhen me bilancin përfundimtar të MT940 (${sum.toFixed(2)} ≠ ${closing}).`);
  }
  return { lines, skipped, warnings, openingBalance: opening, closingBalance: closing };
}

/** :86: i strukturuar me nënfusha ?20…?63 (formati gjerman, që e përdorin disa banka). */
function parse86(info: string) {
  if (!/\?\d{2}/.test(info)) return { purpose: '', name: undefined, account: undefined };
  const f: Record<string, string> = {};
  for (const m of info.matchAll(/\?(\d{2})([^?]*)/g)) f[m[1]] = (f[m[1]] ?? '') + m[2];
  const pick = (...k: string[]) => k.map((x) => f[x] ?? '').join('').trim();
  return {
    purpose: pick('20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '60', '61', '62', '63'),
    name: pick('32', '33') || undefined,
    account: pick('31').replace(/\s/g, '') || pick('38').replace(/\s/g, '') || undefined,
  };
}

// ---------- Hyrja ----------

function decodeText(buf: Buffer) {
  let s = new TextDecoder('utf-8').decode(buf);
  if (s.includes('\ufffd')) s = new TextDecoder('windows-1250').decode(buf);
  return s.replace(/^\ufeff/, '');
}

export async function parseStatement(buf: Buffer, fileName: string, mapping?: Mapping): Promise<ParseResult> {
  const isZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (/\.xls$/i.test(fileName) && !isZip) {
    throw new Error('Formati i vjetër .xls nuk lexohet. Ruaje ekstraktin si .xlsx ose CSV dhe ngarkoje sërish.');
  }
  if (!isZip) {
    const s = decodeText(buf);
    if (/^:20:/m.test(s) && /^:61:/m.test(s)) return { format: 'mt940', headers: [], sample: [], ...parseMt940(s) };
    if (/^\s*</.test(s)) throw new Error('Skedari XML (camt.053) nuk mbështetet ende. Shkarko ekstraktin si Excel, CSV ose MT940.');
    if (/^%PDF/.test(s)) throw new Error('Ekstrakti PDF nuk lexohet. Shkarko nga e-banking versionin Excel, CSV ose MT940.');
    return fromTable('csv', parseCsvText(s), mapping);
  }
  return fromTable('xlsx', await parseXlsx(buf), mapping);
}

function fromTable(format: 'csv' | 'xlsx', table: Cell[][], given?: Mapping): ParseResult {
  const mapping = given ?? detectMapping(table);
  const headerRow = mapping?.headerRow ?? 0;
  const width = Math.max(0, ...table.slice(headerRow, headerRow + 20).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => text(table[headerRow]?.[i] ?? null));
  const sample = table.slice(headerRow + 1, headerRow + 9).map((r) => Array.from({ length: width }, (_, i) => text(r[i] ?? null)));
  if (!mapping) {
    return {
      format, headers, sample, lines: [], skipped: [],
      warnings: ['Nuk u gjetën kolonat e datës dhe shumës. Zgjidhi vetë më poshtë.'],
    };
  }
  const { lines, skipped } = linesFromTable(table, mapping);
  const fin = finishTabular(lines);
  return { format, headers, sample, mapping, lines, skipped, ...fin };
}
