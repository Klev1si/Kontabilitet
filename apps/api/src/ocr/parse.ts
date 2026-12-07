/**
 * Leximi i një fature blerjeje nga teksti (shtresa e tekstit të PDF-së ose OCR i fotos): furnitori (NUI, nr. TVSH, emri),
 * numri, datat dhe shumat sipas normës së TVSH-së. Rregulla të thjeshta për faturat në Kosovë (shqip dhe anglisht);
 * rezultati është propozim që kontabilisti e kontrollon në formë.
 */

export type VatRate = 18 | 8 | 0;
export type ParsedInvoice = {
  supplier: { nui: string | null; vatNumber: string | null; name: string | null };
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  total: string | null;
  lines: { vatRate: VatRate; base: string; vat: string }[];
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
};

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => (c / 100).toFixed(2);

/** 1.234,56 · 1,234.56 · 1234,56 · 1234.56 · 1 234,56 → numër; null kur s'është shumë parash. */
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[\s ']/g, '').replace(/[€]|eur/gi, '');
  if (!/^-?\d[\d.,]*$/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const dec = Math.max(lastDot, lastComma);
  let n: number;
  if (dec >= 0 && s.length - dec - 1 === 2) {
    n = Number(`${s.slice(0, dec).replace(/[.,]/g, '')}.${s.slice(dec + 1)}`);
  } else if (dec >= 0 && s.length - dec - 1 === 3 && (s.match(/[.,]/g)?.length ?? 0) >= 1) {
    n = Number(s.replace(/[.,]/g, '')); // ndarës i mijëshave, pa presje dhjetore
  } else if (dec < 0) {
    n = Number(s);
  } else {
    return null;
  }
  return Number.isFinite(n) ? n : null;
}

const AMOUNT = /-?\d{1,3}(?:[.\s ]\d{3})+(?:,\d{2})?|-?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|-?\d+[.,]\d{2}(?!\d)/g;
/** Shumat në rresht, pa datat, përqindjet, NUI-të dhe numrat e telefonit. */
function amounts(line: string) {
  const cleaned = line
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}(?:[.,]\d+)?\s*%/g, ' ')
    .replace(/\b\d{7,}\b/g, ' ');
  return (cleaned.match(AMOUNT) ?? []).map(parseAmount).filter((n): n is number => n !== null);
}

const DATE = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b|\b(\d{4})-(\d{2})-(\d{2})\b/g;
function dates(line: string) {
  const out: string[] = [];
  for (const m of line.matchAll(DATE)) {
    const [d, mo, y] = m[4] ? [Number(m[6]), Number(m[5]), Number(m[4])] : [Number(m[1]), Number(m[2]), Number(m[3].length === 2 ? `20${m[3]}` : m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) continue;
    const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (new Date(`${iso}T00:00:00Z`).getUTCDate() === d) out.push(iso);
  }
  return out;
}

/** Norma e TVSH-së në një rresht "TVSH 18%" (OCR shpesh e lexon "%" si "96" ose "9o"). */
function vatRateIn(l: string): VatRate | null {
  const m = l.match(/(?:tvsh|vat|pdv)[^\d]{0,12}(18|8|0)\s*(?:%|96|9o|o\/o|pct)?(?!\d)/);
  if (m) return Number(m[1]) as VatRate;
  const n = l.match(/\b(18|8)\s*(?:%|96)\s*(?:tvsh|vat)/);
  return n ? (Number(n[1]) as VatRate) : null;
}

export function parseInvoiceText(text: string, own: { nui?: string | null; vatNumber?: string | null; fiscalNumber?: string | null } = {}): ParsedInvoice {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const low = lines.map(plain);
  const warnings: string[] = [];
  const ownIds = new Set([own.nui, own.vatNumber, own.fiscalNumber].filter(Boolean) as string[]);

  // Blerësi: rreshtat pas "blerësi/klienti/buyer" i përjashtojmë nga kërkimi i furnitorit
  const buyerFrom = low.findIndex((l) => /^(bleresi|klienti|buyer|customer|bill to|faturuar per)\b/.test(l) || /\b(bleresi|buyer)\s*:/.test(l));
  const isBuyerLine = (i: number) => buyerFrom >= 0 && i >= buyerFrom && i <= buyerFrom + 3;

  // ---------- Furnitori ----------
  let nui: string | null = null;
  let vatNumber: string | null = null;
  for (const [i, l] of low.entries()) {
    if (isBuyerLine(i)) continue;
    for (const m of l.matchAll(/\b(\d{9})\b/g)) {
      const id = m[1];
      if (ownIds.has(id)) continue;
      const before = l.slice(Math.max(0, m.index! - 30), m.index);
      if (/tvsh|vat|pdv/.test(before) && /nr|numri|no|id|#|:/.test(before) || /^330/.test(id)) {
        vatNumber ??= id;
      } else if (/nui|nrb|unik|biznes|nipt|fiskal|business|tax id|id\b/.test(before) || /^8[01]/.test(id)) {
        nui ??= id;
      }
    }
  }
  const nameIdx = lines.findIndex((l, i) => !isBuyerLine(i) && /\b(sh\.?\s?p\.?\s?k|sh\.?\s?a\.?|l\.?l\.?c|gmbh|d\.?o\.?o|srl|n\.?p\.?|b\.?i\.?)\b/i.test(l) && !/fatur|invoice/i.test(l));
  let name = nameIdx >= 0 ? lines[nameIdx] : null;
  if (!name) name = lines.find((l) => l.length >= 4 && /[A-ZËÇ]{3}/.test(l) && !/fatur|invoice|nui|tvsh/i.test(l)) ?? null;
  if (name) name = name.replace(/\s*(nui|nrb|nr\.?\s*tvsh)[:\s].*$/i, '').replace(/[|•·]+$/, '').trim().slice(0, 120) || null;

  // ---------- Numri i faturës ----------
  let number: string | null = null;
  for (const l of lines) {
    const m = l.match(/(?:fatur(?:a|ë|e|ës|es)|invoice|faktur[ae])(?![a-z])[^\n]{0,25}?(?:nr|no|numri|number|#)\.?\s*[:.]?\s*([A-Z0-9][A-Z0-9\-/.]{1,30})/i)
      ?? l.match(/(?:nr|numri)\.?\s*(?:i\s*)?(?:fatur[ëe]s)\s*[:.]?\s*([A-Z0-9][A-Z0-9\-/.]{1,30})/i);
    if (m && /\d/.test(m[1])) {
      number = m[1].replace(/[.\-/]+$/, '');
      break;
    }
  }

  // ---------- Datat ----------
  let issueDate: string | null = null;
  let dueDate: string | null = null;
  for (const [i, l] of low.entries()) {
    const ds = dates(lines[i]);
    if (!ds.length) continue;
    if (!dueDate && /afat|due|data e pageses|maturim|paguhet deri|valuta/.test(l)) dueDate = ds[0];
    else if (!issueDate && /data e (leshimit|fatur)|data:|date|dt\.|leshuar|issued/.test(l)) issueDate = ds[0];
  }
  if (!issueDate) issueDate = lines.flatMap(dates).find((d) => d !== dueDate) ?? null;
  if (dueDate && issueDate && dueDate < issueDate) [issueDate, dueDate] = [dueDate, issueDate];

  // ---------- Shumat ----------
  const vat = new Map<VatRate, number>();
  const baseBy = new Map<VatRate, number>();
  let base: number | null = null;
  const totals: number[] = [];
  for (const [i, l] of low.entries()) {
    const a = amounts(lines[i]);
    if (!a.length) continue;
    const last = a[a.length - 1];
    const isBase = /pa tvsh|pa vat|neto|nentotal|subtotal|baza|vlera e tatueshme|excl/.test(l);
    // "Baza 8%: 120,00   TVSH 8%: 9,60" në një rresht
    const both = isBase && a.length >= 2 && /(?:tvsh|vat)\s*\d/.test(l.replace(/^.*?(?:baza|neto|subtotal)/, '')) ? vatRateIn(l.replace(/^.*?(?:baza|neto|subtotal)[^\d]*\d+\s*%?/, '')) : null;
    if (both !== null) {
      baseBy.set(both, (baseBy.get(both) ?? 0) + a[0]);
      vat.set(both, (vat.get(both) ?? 0) + last);
      continue;
    }
    if (isBase) {
      base ??= last;
      continue;
    }
    const r = vatRateIn(l);
    if (r !== null && !/total|gjithsej/.test(l)) {
      vat.set(r, (vat.get(r) ?? 0) + last);
      continue;
    }
    if (/total|gjithsej|per pagese|shuma per|amount due|te paguhet|grand/.test(l)) totals.push(last);
  }
  const total = totals.length ? Math.max(...totals) : null;

  // Bazat sipas normës: nga TVSH-ja e lexuar, pastaj kontrolli me totalin
  const out: { vatRate: VatRate; base: number; vat: number }[] = [];
  for (const [r, v] of vat) if (r > 0 && v > 0) out.push({ vatRate: r, base: baseBy.get(r) ?? v / (r / 100), vat: v });
  if (out.length === 1 && base !== null) out[0].base = base; // baza e shkruar është më e saktë se pjesëtimi
  const sumOut = () => out.reduce((s, x) => s + x.base + x.vat, 0);
  if (!out.length && total !== null) {
    if (base !== null && cents(total - base) > 0) {
      const v = total - base;
      const r = Math.abs(v - base * 0.18) <= Math.max(0.05, base * 0.002) ? 18 : Math.abs(v - base * 0.08) <= Math.max(0.05, base * 0.002) ? 8 : null;
      if (r) out.push({ vatRate: r, base, vat: v });
      else warnings.push('TVSH-ja nuk përputhet me 18% ose 8% të bazës: kontrolloni normat');
    } else if (base !== null && cents(total - base) === 0) {
      out.push({ vatRate: 0, base, vat: 0 });
    } else {
      out.push({ vatRate: 18, base: total / 1.18, vat: total - total / 1.18 });
      warnings.push('U gjet vetëm totali: supozohet TVSH 18%');
    }
  } else if (out.length && total !== null) {
    const diff = cents(total) - cents(sumOut());
    if (diff > 0 && diff >= 50) {
      // Pjesa pa TVSH (p.sh. artikuj 0%) për të arritur totalin
      out.push({ vatRate: 0, base: diff / 100, vat: 0 });
      warnings.push('Një pjesë e totalit nuk ka TVSH: u shtua si 0%');
    } else if (Math.abs(diff) > 2) {
      warnings.push(`Shumat nuk barazohen me totalin (diferencë ${money(diff)} €)`);
    }
  }

  const lines2 = out.map((x) => ({ vatRate: x.vatRate, base: money(cents(x.base)), vat: money(cents(x.vat)) }));
  if (!nui && !vatNumber) warnings.push('NUI-ja e furnitorit nuk u gjet');
  if (!number) warnings.push('Numri i faturës nuk u gjet');
  if (!issueDate) warnings.push('Data e faturës nuk u gjet');
  if (total === null) warnings.push('Totali nuk u gjet');
  const found = [nui || vatNumber, number, issueDate, total !== null, lines2.length > 0].filter(Boolean).length;
  return {
    supplier: { nui, vatNumber, name },
    number, issueDate, dueDate,
    total: total === null ? (lines2.length ? money(lines2.reduce((s, x) => s + cents(Number(x.base)) + cents(Number(x.vat)), 0)) : null) : money(cents(total)),
    lines: lines2,
    warnings,
    confidence: found === 5 && warnings.length === 0 ? 'high' : found >= 3 ? 'medium' : 'low',
  };
}
