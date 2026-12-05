import Decimal from 'decimal.js';
import { XMLParser } from 'fast-xml-parser';
import { createHash } from 'node:crypto';

/** Një rresht i ekstraktit, i normalizuar. Shuma pozitive = hyrje, negative = dalje. */
export type StatementRow = {
  date: string;
  amount: string;
  description: string;
  counterparty: string | null;
  reference: string | null;
};

export class StatementError extends Error {}

// ---------- CSV ----------

export type DateFormat = 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'MM/DD/YYYY';

export type CsvMapping = {
  /** Indekset e kolonave, nga 0 */
  date: number;
  /** Ose një kolonë me shenjë, ose dy kolona: debi (dalje) dhe kredi (hyrje) */
  amount?: number;
  debit?: number;
  credit?: number;
  description: number[];
  counterparty?: number;
  reference?: number;
};

export type CsvOptions = {
  delimiter?: string;
  hasHeader: boolean;
  dateFormat: DateFormat;
  decimal: ',' | '.';
  mapping: CsvMapping;
};

/** Ndan CSV-në duke respektuar thonjëzat ("a;b" dhe "" brenda fushës) dhe rreshtat CRLF. */
export function splitCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** Ndarësi më i shpeshtë në rreshtin e parë (jashtë thonjëzave). */
export function detectDelimiter(text: string): string {
  const first = text.replace(/^﻿/, '').split(/\r?\n/)[0] ?? '';
  const outside = first.replace(/"[^"]*"/g, '');
  const counts = [';', ',', '\t', '|'].map((d) => [d, outside.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ';';
}

/** "1.234,50", "-1 234.50", "(12,00)", "12,00-", "€ 5,00" -> Decimal */
export function parseAmount(raw: string, decimal: ',' | '.'): Decimal | null {
  let s = raw.trim().replace(/[€$\s ]|EUR/gi, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith('-')) {
    neg = true;
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  const thousands = decimal === ',' ? '.' : ',';
  s = s.split(thousands).join('');
  if (decimal === ',') s = s.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const d = new Decimal(s);
  return neg ? d.neg() : d;
}

export function parseDate(raw: string, format: DateFormat): string | null {
  const s = raw.trim().slice(0, 10);
  let y: string, m: string, d: string;
  let parts: RegExpMatchArray | null;
  if (format === 'YYYY-MM-DD') {
    parts = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!parts) return null;
    [, y, m, d] = parts;
  } else {
    parts = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (!parts) return null;
    if (format === 'MM/DD/YYYY') [, m, d, y] = parts;
    else [, d, m, y] = parts;
  }
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

export function parseCsv(text: string, o: CsvOptions): StatementRow[] {
  const delimiter = o.delimiter || detectDelimiter(text);
  const all = splitCsv(text, delimiter);
  const rows = o.hasHeader ? all.slice(1) : all;
  const m = o.mapping;
  if (m.amount === undefined && (m.debit === undefined || m.credit === undefined)) {
    throw new StatementError('Zgjidh kolonën e shumës, ose kolonat debi dhe kredi');
  }
  const out: StatementRow[] = [];
  rows.forEach((r, i) => {
    const line = i + 1 + (o.hasHeader ? 1 : 0);
    const cell = (k?: number) => (k === undefined ? '' : (r[k] ?? '').trim());
    const date = parseDate(cell(m.date), o.dateFormat);
    // Rreshtat pa datë (p.sh. "Saldo fillestare", totale) anashkalohen.
    if (!date) {
      if (cell(m.date) === '' || !/\d/.test(cell(m.date))) return;
      throw new StatementError(`Rreshti ${line}: data "${cell(m.date)}" nuk lexohet me formatin ${o.dateFormat}`);
    }
    let amount: Decimal | null;
    if (m.amount !== undefined) {
      amount = parseAmount(cell(m.amount), o.decimal);
    } else {
      const debit = parseAmount(cell(m.debit), o.decimal) ?? new Decimal(0);
      const credit = parseAmount(cell(m.credit), o.decimal) ?? new Decimal(0);
      // Debi në ekstrakt = para që dalin nga llogaria
      amount = credit.abs().minus(debit.abs());
    }
    if (amount === null) throw new StatementError(`Rreshti ${line}: shuma nuk lexohet`);
    if (amount.isZero()) return;
    out.push({
      date,
      amount: amount.toFixed(2),
      description: m.description.map((k) => cell(k)).filter(Boolean).join(' · '),
      counterparty: cell(m.counterparty) || null,
      reference: cell(m.reference) || null,
    });
  });
  return out;
}

// ---------- CAMT.053 (ISO 20022) ----------

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return String((v as Record<string, unknown>)['#text'] ?? '');
  return String(v);
};

/** Lexon CAMT.053: çdo <Ntry> bëhet rresht. Kthen edhe IBAN-in e llogarisë nga <Stmt><Acct>. */
export function parseCamt053(xml: string): { iban: string | null; rows: StatementRow[] } {
  const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false, trimValues: true });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new StatementError('Skedari XML nuk lexohet');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const root = (doc as any)?.Document?.BkToCstmrStmt;
  if (!root) throw new StatementError('Skedari nuk është ekstrakt CAMT.053 (mungon BkToCstmrStmt)');
  let iban: string | null = null;
  const rows: StatementRow[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const stmt of asArray<any>(root.Stmt)) {
    iban ??= text(stmt?.Acct?.Id?.IBAN) || null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const e of asArray<any>(stmt.Ntry)) {
      if (text(e.Sts?.Cd ?? e.Sts) && !['BOOK', ''].includes(text(e.Sts?.Cd ?? e.Sts))) continue; // vetëm të regjistruarat
      const amt = new Decimal(text(e.Amt) || '0');
      const credit = text(e.CdtDbtInd) === 'CRDT';
      const date = text(e.BookgDt?.Dt) || text(e.BookgDt?.DtTm).slice(0, 10) || text(e.ValDt?.Dt);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const txs = asArray<any>(e.NtryDtls?.TxDtls);
      const tx = txs[0] ?? {};
      const parties = tx.RltdPties ?? {};
      const party = credit ? parties.Dbtr : parties.Cdtr;
      const counterparty = text(party?.Nm) || text(party?.Pty?.Nm) || null;
      const ustrd = txs.flatMap((t) => asArray(t.RmtInf?.Ustrd).map(text)).filter(Boolean);
      const description = [...ustrd, text(e.AddtlNtryInf)].filter(Boolean).join(' · ');
      const reference = text(tx.Refs?.EndToEndId) && text(tx.Refs?.EndToEndId) !== 'NOTPROVIDED'
        ? text(tx.Refs?.EndToEndId)
        : text(e.AcctSvcrRef) || text(e.NtryRef) || null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new StatementError('Një hyrje në CAMT.053 nuk ka datë regjistrimi');
      if (amt.isZero()) continue;
      rows.push({ date, amount: (credit ? amt : amt.neg()).toFixed(2), description, counterparty, reference });
    }
  }
  return { iban, rows };
}

// ---------- Gjurmët kundër importit të dyfishtë ----------

/**
 * Gjurma e çdo rreshti: të dhënat + sa herë është parë i njëjti rresht në këtë skedar.
 * Kështu dy tarifa identike në të njëjtën ditë mbeten dy transaksione, por i njëjti ekstrakt
 * (ose dy ekstrakte që mbivendosen) nuk importohet dy herë.
 */
export function fingerprints(rows: StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = [r.date, r.amount, r.reference ?? '', r.description.trim().toLowerCase(), (r.counterparty ?? '').trim().toLowerCase()].join('|');
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return createHash('sha256').update(`${key}#${n}`).digest('hex');
  });
}
