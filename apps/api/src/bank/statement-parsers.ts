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

// ---------- MT940 (SWIFT) ----------

/** Fushat e një deklarate MT940: rreshtat që vazhdojnë pa etiketë i bashkohen etiketës së mëparshme. */
function mt940Fields(text: string): { tag: string; value: string }[] {
  const out: { tag: string; value: string }[] = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) out.push({ tag: m[1], value: m[2] });
    else if (/^-\}?$|^\{[1-5]:|^\}$/.test(line.trim()) || line.trim() === '-') continue; // kufijtë e mesazhit SWIFT
    else if (out.length && line.trim()) out[out.length - 1].value += `\n${line}`;
  }
  return out;
}

const mt940Amount = (s: string) => {
  if (!/^\d+(,\d{0,2})?$/.test(s)) throw new StatementError(`Shuma "${s}" në MT940 nuk lexohet`);
  return new Decimal(s.replace(',', '.'));
};
const mt940Date = (yymmdd: string) => {
  const d = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  if (Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new StatementError(`Data "${yymmdd}" në MT940 nuk lexohet`);
  return d;
};
/** Saldo :60F:/:62F: → C|D, data, monedha, shuma. */
const mt940Balance = (v: string) => {
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)/.exec(v.trim());
  if (!m) throw new StatementError(`Saldo "${v}" në MT940 nuk lexohet`);
  const a = mt940Amount(m[4]);
  return { amount: m[1] === 'D' ? a.neg() : a, currency: m[3] };
};

/**
 * Lexon informacionin :86:. Formati i strukturuar (?20–?29 qëllimi, ?32/?33 emri i palës) ose kodet SWIFT
 * (/REMI/, /NAME/, /EREF/) ose tekst i lirë.
 */
function mt940Info(v: string): { description: string; counterparty: string | null; reference: string | null } {
  const flat = v.replace(/\n/g, '');
  if (/\?2\d/.test(flat)) {
    const parts = new Map<string, string>();
    for (const m of flat.matchAll(/\?(\d{2})([^?]*)/g)) parts.set(m[1], (parts.get(m[1]) ?? '') + m[2]);
    const purpose = [...parts.entries()].filter(([k]) => k >= '20' && k <= '29' || k >= '60' && k <= '63').map(([, x]) => x.trim()).join(' ').trim();
    const eref = /EREF\+(\S+)/.exec(purpose)?.[1] ?? null;
    return {
      description: purpose.replace(/(EREF|SVWZ|KREF|MREF)\+/g, '').replace(/\s+/g, ' ').trim() || (parts.get('00') ?? '').trim(),
      counterparty: `${parts.get('32') ?? ''}${parts.get('33') ?? ''}`.trim() || null,
      reference: eref,
    };
  }
  if (/^\/[A-Z]{3,4}\//.test(flat)) {
    const codes = new Map<string, string>();
    for (const m of flat.matchAll(/\/([A-Z]{3,4})\/([^/]*(?:\/(?![A-Z]{3,4}\/)[^/]*)*)/g)) codes.set(m[1], m[2].trim());
    return {
      description: codes.get('REMI') ?? codes.get('PURP') ?? flat,
      counterparty: codes.get('NAME') ?? null,
      reference: codes.get('EREF') ?? null,
    };
  }
  return { description: v.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim(), counterparty: null, reference: null };
}

/**
 * Lexon ekstraktin MT940 (SWIFT): çdo :61: bëhet rresht, me përshkrimin nga :86: që e pason.
 * Kontrollon që saldo fillestare + lëvizjet = saldo përfundimtare për çdo deklaratë.
 */
export function parseMt940(text: string): { iban: string | null; rows: StatementRow[] } {
  const fields = mt940Fields(text);
  if (!fields.some((f) => f.tag === '61') && !fields.some((f) => f.tag === '60F' || f.tag === '60M')) {
    throw new StatementError('Skedari nuk është ekstrakt MT940 (mungojnë :60F: dhe :61:)');
  }
  let iban: string | null = null;
  const rows: StatementRow[] = [];
  let opening: Decimal | null = null;
  let moved = new Decimal(0);
  let last: StatementRow | null = null;
  for (const f of fields) {
    switch (f.tag) {
      case '25': {
        const acct = f.value.replace(/\s+/g, '').toUpperCase();
        const m = /[A-Z]{2}\d{2}[A-Z0-9]{8,30}/.exec(acct);
        if (m) iban ??= m[0];
        break;
      }
      case '60F': case '60M':
        opening = mt940Balance(f.value).amount;
        moved = new Decimal(0);
        break;
      case '61': {
        const m = /^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?([\d,]+)([NFS][A-Z0-9]{3})([^\n]*?)(?:\/\/([^\n]*))?(?:\n([\s\S]*))?$/.exec(f.value);
        if (!m) throw new StatementError(`Rreshti :61:${f.value.split('\n')[0]} nuk lexohet`);
        const a = mt940Amount(m[5]);
        // RC = anulim i një kreditimi (del), RD = anulim i një debitimi (hyn)
        const amount = m[3] === 'C' || m[3] === 'RD' ? a : a.neg();
        moved = moved.plus(amount);
        const ref = m[7].trim();
        last = {
          date: mt940Date(m[1]), amount: amount.toFixed(2), description: (m[9] ?? '').trim(), counterparty: null,
          reference: ref && ref !== 'NONREF' ? ref : (m[8]?.trim() || null),
        };
        if (!a.isZero()) rows.push(last);
        break;
      }
      case '86': {
        if (!last) break;
        const info = mt940Info(f.value);
        last.description = [info.description, last.description].filter(Boolean).join(' · ');
        last.counterparty = info.counterparty;
        if (info.reference) last.reference = info.reference;
        last = null;
        break;
      }
      case '62F': case '62M': {
        const closing = mt940Balance(f.value).amount;
        if (opening && !opening.plus(moved).equals(closing)) {
          throw new StatementError(`Ekstrakti MT940 nuk përputhet: saldo fillestare ${opening.toFixed(2)} + lëvizjet ${moved.toFixed(2)} ≠ saldo përfundimtare ${closing.toFixed(2)}`);
        }
        opening = null;
        last = null;
        break;
      }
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
