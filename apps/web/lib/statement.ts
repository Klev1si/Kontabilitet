/**
 * Ndihmës për parapamjen e ekstraktit bankar në shfletues. Leximi i vërtetë bëhet në API;
 * këtu vetëm ndajmë kolonat që përdoruesi të zgjedhë cila është data, shuma, etj.
 */

export type DateFormat = 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'MM/DD/YYYY';
export type Role = 'date' | 'amount' | 'debit' | 'credit' | 'description' | 'counterparty' | 'reference' | '';

export const ROLES: { value: Role; label: string }[] = [
  { value: '', label: '— mos e përdor' },
  { value: 'date', label: 'Data' },
  { value: 'amount', label: 'Shuma (me shenjë)' },
  { value: 'debit', label: 'Debi (dalje)' },
  { value: 'credit', label: 'Kredi (hyrje)' },
  { value: 'description', label: 'Përshkrimi' },
  { value: 'counterparty', label: 'Pala' },
  { value: 'reference', label: 'Referenca' },
];

/** Skedarët nga bankat vijnë shpesh në Windows-1250; nëse UTF-8 jep shenja të prishura, provojmë atë. */
export async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('�')) return utf8;
  try {
    return new TextDecoder('windows-1250').decode(buf);
  } catch {
    return utf8;
  }
}

export function splitCsv(text: string, delimiter: string, maxRows = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length && rows.length < maxRows; i++) {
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
  if (rows.length < maxRows && row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const first = text.replace(/^﻿/, '').split(/\r?\n/)[0] ?? '';
  const outside = first.replace(/"[^"]*"/g, '');
  const counts = [';', ',', '\t', '|'].map((d) => [d, outside.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ';';
}

const HINTS: [Exclude<Role, ''>, RegExp][] = [
  ['date', /^(data|date|booking|dt\.?|data e (valut|regjistr|transaksion))/i],
  ['debit', /(debi|debit|dalje|tërheqje|terheqje|withdraw)/i],
  ['credit', /(kredi|credit|hyrje|depozit|deposit)/i],
  ['amount', /(shuma|amount|vlera|iznos)/i],
  ['counterparty', /(pala|partner|emri|beneficiar|paguesi|counterparty|payer|payee|name)/i],
  ['reference', /(ref|nr\.? (i )?transaksion|id)/i],
  ['description', /(përshkrim|pershkrim|description|detaj|qëllim|qellim|purpose|memo|shpjegim)/i],
];

/** Me kokë kolonash: rolet sipas emrave. Pa kokë: data te kolona e parë që duket datë. */
export function guessRoles(rows: string[][], hasHeader: boolean): Role[] {
  const n = Math.max(...rows.slice(0, 10).map((r) => r.length), 0);
  const roles: Role[] = Array(n).fill('');
  if (hasHeader && rows[0]) {
    const used = new Set<Role>();
    rows[0].forEach((h, i) => {
      const hit = HINTS.find(([role, re]) => re.test(h.trim()) && (role === 'description' || !used.has(role)));
      if (hit) {
        roles[i] = hit[0];
        used.add(hit[0]);
      }
    });
  }
  const sample = rows.slice(hasHeader ? 1 : 0, 12);
  if (!roles.includes('date')) {
    const i = [...Array(n).keys()].find((k) => sample.some((r) => /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test((r[k] ?? '').trim())));
    if (i !== undefined) roles[i] = 'date';
  }
  if (roles.includes('debit') !== roles.includes('credit')) {
    // Vetëm njëra prej tyre: më mirë si shumë me shenjë
    const i = roles.findIndex((r) => r === 'debit' || r === 'credit');
    roles[i] = 'amount';
  }
  return roles;
}

export function guessDateFormat(values: string[]): DateFormat {
  const v = values.map((x) => x.trim()).filter(Boolean);
  if (v.some((x) => /^\d{4}-\d{1,2}-\d{1,2}/.test(x))) return 'YYYY-MM-DD';
  if (v.some((x) => /^\d{1,2}\.\d{1,2}\.\d{4}/.test(x))) return 'DD.MM.YYYY';
  // Me /: nëse pjesa e dytë kalon 12, është muaj/ditë
  if (v.some((x) => /^\d{1,2}\/(1[3-9]|2\d|3[01])\/\d{4}/.test(x))) return 'MM/DD/YYYY';
  return 'DD/MM/YYYY';
}

export function guessDecimal(values: string[]): ',' | '.' {
  const v = values.map((x) => x.trim()).filter(Boolean);
  const comma = v.filter((x) => /,\d{1,2}\)?-?$/.test(x)).length;
  const dot = v.filter((x) => /\.\d{1,2}\)?-?$/.test(x)).length;
  return comma >= dot ? ',' : '.';
}
