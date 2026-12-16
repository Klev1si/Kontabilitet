import Decimal from 'decimal.js';
import { norm } from './statement-parser';

/*
 * Përputhja automatike e rreshtave të bankës. Funksione të pastra: marrin rreshtin dhe kandidatët
 * (faturat e hapura, pagesat e pabarazuara, partnerët) dhe kthejnë sugjerime me pikë 0–100.
 * Sugjerimet me ≥ AUTO_SCORE konfirmohen me një klik ("Konfirmo të sigurtat").
 */

export const AUTO_SCORE = 80;

export type MatchLine = {
  date: string;
  amount: string;
  description: string;
  counterparty?: string | null;
  counterpartyAccount?: string | null;
  reference?: string | null;
};
export type OpenInvoice = { id: string; kind: 'sale' | 'purchase'; number: string | null; partnerId: string; partnerName: string; issueDate: string; balance: string };
export type OpenPayment = { id: string; kind: 'receipt' | 'disbursement'; date: string; amount: string; partnerId: string; partnerName: string; reference: string | null };
export type PartnerInfo = { id: string; name: string; nui: string | null; kind: 'customer' | 'supplier' | 'both' };
export type AccountInfo = { id: string; code: string; name: string };

export type Candidates = {
  invoices: OpenInvoice[];
  payments: OpenPayment[];
  partners: PartnerInfo[];
  /** IBAN-et e mësuara: llogaria e normalizuar → partneri */
  partnerAccounts: Map<string, string>;
  /** Llogaritë sipas kodit (5600, 4900, 2200, …) */
  accounts: Map<string, AccountInfo>;
};

export type Allocation = { invoiceId: string; number: string | null; amount: string };
export type Suggestion =
  | { type: 'payment'; score: number; reason: string; paymentId: string; partnerName: string; date: string }
  | { type: 'new_payment'; score: number; reason: string; partnerId: string; partnerName: string; allocations: Allocation[]; advance: string }
  | { type: 'entry'; score: number; reason: string; accountId: string; accountCode: string; accountName: string };

export const normalizeAccount = (s: string) => s.replace(/[^0-9a-z]/gi, '').toUpperCase();

const LEGAL = new Set(['shpk', 'sh p k', 'llc', 'ltd', 'doo', 'd o o', 'bi', 'nt', 'sha', 'sh a', 'ok', 'ngo', 'jsc', 'gmbh', 'shpk.']);
const words = (s: string) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();

/** Fjalët dalluese të emrit të partnerit, pa formën juridike (SH.P.K., L.L.C. …). */
function nameTokens(name: string) {
  let w = words(name);
  for (const l of LEGAL) w = w.replace(new RegExp(`(^| )${l}( |$)`, 'g'), ' ');
  return w.split(' ').filter((t) => t.length >= 3);
}

const hasWord = (haystack: string, w: string) => new RegExp(`(^| )${w}( |$)`).test(haystack);

/** Gjen numrin e faturës në tekst, edhe pa zerot përpara (2026-00012 = 2026/12). */
export function mentionsNumber(text: string, number: string | null) {
  if (!number) return false;
  const parts = number.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!parts.length || parts.join('').length < 3) return false;
  const pat = parts.map((p) => (/^\d+$/.test(p) ? `0*${String(Number(p))}` : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('[\\s\\-/._]*');
  return new RegExp(`(?<![a-z0-9])${pat}(?![0-9])`, 'i').test(text);
}

type PartnerHit = { partnerId: string; score: number; reason: string };

export function detectPartners(line: MatchLine, c: Candidates): PartnerHit[] {
  const hits = new Map<string, PartnerHit>();
  const add = (h: PartnerHit) => {
    const cur = hits.get(h.partnerId);
    if (!cur || cur.score < h.score) hits.set(h.partnerId, h);
  };
  if (line.counterpartyAccount) {
    const id = c.partnerAccounts.get(normalizeAccount(line.counterpartyAccount));
    if (id) add({ partnerId: id, score: 90, reason: 'Llogaria bankare e partnerit e njohur' });
  }
  const cp = words(line.counterparty ?? '');
  const all = words(`${line.counterparty ?? ''} ${line.description} ${line.reference ?? ''}`);
  for (const p of c.partners) {
    if (p.nui && p.nui.length >= 8 && hasWord(all, p.nui.toLowerCase())) add({ partnerId: p.id, score: 85, reason: `NUI ${p.nui} në përshkrim` });
    const t = nameTokens(p.name);
    if (!t.length || !t.some((x) => x.length >= 4)) continue;
    if (cp && t.every((x) => hasWord(cp, x))) add({ partnerId: p.id, score: 75, reason: `Emri "${p.name}" te pala` });
    else if (t.every((x) => hasWord(all, x))) add({ partnerId: p.id, score: 65, reason: `Emri "${p.name}" në përshkrim` });
  }
  return [...hits.values()].sort((a, b) => b.score - a.score);
}

/** Shpërndan shumën te faturat sipas radhës; teprica mbetet avans. */
function allocate(amount: Decimal, invs: OpenInvoice[]) {
  let left = amount;
  const allocations: Allocation[] = [];
  for (const inv of invs) {
    if (left.lte(0)) break;
    const take = Decimal.min(left, inv.balance);
    if (take.lte(0)) continue;
    allocations.push({ invoiceId: inv.id, number: inv.number, amount: take.toFixed(2) });
    left = left.minus(take);
  }
  return { allocations, advance: left.toFixed(2) };
}

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

const ENTRY_RULES: { sign: 1 | -1; re: RegExp; code: string; score: number; reason: string }[] = [
  { sign: -1, re: /provizion|komision|tarif|mirembajtj|shpenzime? bankar|bank (fee|charge)|\bfee\b|charges?\b|naknad|provizij|kartel.*vjetor/, code: '5600', score: 85, reason: 'Provizion / shpenzim bankar' },
  { sign: 1, re: /kamat|interest|camat/, code: '4900', score: 70, reason: 'Kamatë nga banka' },
  { sign: -1, re: /\btrust\b|kontribut.*pension|pension/, code: '2320', score: 60, reason: 'Pagesë e kontributeve pensionale' },
  { sign: -1, re: /\btvsh\b|\bvat\b/, code: '2200', score: 60, reason: 'Pagesë e TVSH-së' },
  { sign: -1, re: /tatim.*pag|\btap\b/, code: '2310', score: 60, reason: 'Pagesë e tatimit në paga' },
  { sign: -1, re: /\bpag(a|at|e)\b|\brrog|salary|wage/, code: '2300', score: 55, reason: 'Pagesë e pagave' },
];

export function suggest(line: MatchLine, c: Candidates): Suggestion[] {
  const amount = new Decimal(line.amount);
  const incoming = amount.gt(0);
  const abs = amount.abs();
  const invKind = incoming ? 'sale' : 'purchase';
  const payKind = incoming ? 'receipt' : 'disbursement';
  const text = `${line.description} ${line.reference ?? ''} ${line.counterparty ?? ''}`;
  const out: Suggestion[] = [];
  const partners = detectPartners(line, c);
  const partnerScore = new Map(partners.map((p) => [p.partnerId, p]));

  // 1) Pagesë e regjistruar më parë me dorë: e njëjta shumë dhe drejtim, data afër.
  for (const p of c.payments) {
    if (p.kind !== payKind || !abs.eq(p.amount)) continue;
    const d = daysBetween(p.date, line.date);
    if (d > 10) continue;
    let score = 94 - Math.round(d * 2);
    if (p.reference && line.reference && normalizeAccount(p.reference) === normalizeAccount(line.reference)) score += 5;
    if (partnerScore.has(p.partnerId)) score += 3;
    out.push({ type: 'payment', score: Math.min(score, 99), reason: `Pagesa e regjistruar më ${p.date}`, paymentId: p.id, partnerName: p.partnerName, date: p.date });
  }

  const open = c.invoices.filter((i) => i.kind === invKind).sort((a, b) => a.issueDate.localeCompare(b.issueDate));
  const byPartner = (id: string) => open.filter((i) => i.partnerId === id);
  const name = (id: string) => c.partners.find((p) => p.id === id)?.name ?? open.find((i) => i.partnerId === id)?.partnerName ?? '';

  // 2) Numri i faturës në përshkrim/referencë.
  const mentioned = open.filter((i) => mentionsNumber(text, i.number));
  const mentionedPartners = [...new Set(mentioned.map((i) => i.partnerId))];
  if (mentionedPartners.length === 1) {
    const pid = mentionedPartners[0];
    const sum = mentioned.reduce((s, i) => s.plus(i.balance), new Decimal(0));
    const { allocations, advance } = allocate(abs, mentioned);
    const nums = mentioned.map((i) => i.number).join(', ');
    const score = sum.eq(abs) ? 95 : abs.lt(sum) ? 82 : 78;
    const reason = sum.eq(abs) ? `Fatura ${nums} në përshkrim, shuma përputhet` : abs.lt(sum) ? `Fatura ${nums} në përshkrim, pagesë e pjesshme` : `Fatura ${nums} në përshkrim, me tepricë si avans`;
    out.push({ type: 'new_payment', score, reason, partnerId: pid, partnerName: name(pid), allocations, advance });
  }

  // 3) Partneri i njohur (IBAN, NUI, emri) dhe faturat e tij të hapura.
  for (const h of partners) {
    if (mentionedPartners.includes(h.partnerId)) continue;
    const invs = byPartner(h.partnerId);
    const exact = invs.find((i) => abs.eq(i.balance));
    const total = invs.reduce((s, i) => s.plus(i.balance), new Decimal(0));
    let s: Suggestion;
    if (exact) {
      s = { type: 'new_payment', score: Math.min(h.score + 10, 94), reason: `${h.reason}; shuma = fatura ${exact.number}`, partnerId: h.partnerId, partnerName: name(h.partnerId), allocations: [{ invoiceId: exact.id, number: exact.number, amount: abs.toFixed(2) }], advance: '0.00' };
    } else if (invs.length && total.eq(abs)) {
      s = { type: 'new_payment', score: Math.min(h.score + 5, 92), reason: `${h.reason}; mbyll të gjitha faturat e hapura`, partnerId: h.partnerId, partnerName: name(h.partnerId), ...allocate(abs, invs) };
    } else if (invs.length && abs.lt(total)) {
      s = { type: 'new_payment', score: h.score - 10, reason: `${h.reason}; shpërndahet te faturat më të vjetra`, partnerId: h.partnerId, partnerName: name(h.partnerId), ...allocate(abs, invs) };
    } else {
      s = { type: 'new_payment', score: h.score - 20, reason: invs.length ? `${h.reason}; teprica mbetet avans` : `${h.reason}; pa fatura të hapura (avans)`, partnerId: h.partnerId, partnerName: name(h.partnerId), ...allocate(abs, invs) };
    }
    out.push(s);
  }

  // 4) Vetëm shuma: një faturë e vetme me këtë mbetje.
  if (!partners.length && mentionedPartners.length === 0) {
    const same = open.filter((i) => abs.eq(i.balance));
    if (same.length === 1) {
      const i = same[0];
      out.push({ type: 'new_payment', score: 60, reason: `Shuma përputhet me faturën ${i.number} (${i.partnerName})`, partnerId: i.partnerId, partnerName: i.partnerName, allocations: [{ invoiceId: i.id, number: i.number, amount: abs.toFixed(2) }], advance: '0.00' });
    }
  }

  // 5) Lëvizje pa partner: provizione, kamata, tatime, paga.
  const t = words(text);
  for (const r of ENTRY_RULES) {
    if ((r.sign === 1) !== incoming || !r.re.test(t)) continue;
    const a = c.accounts.get(r.code);
    if (a) out.push({ type: 'entry', score: r.score, reason: r.reason, accountId: a.id, accountCode: a.code, accountName: a.name });
    break;
  }

  const seen = new Set<string>();
  return out
    .sort((a, b) => b.score - a.score)
    .filter((s) => {
      const key = s.type === 'payment' ? s.paymentId : s.type === 'entry' ? s.accountId : `${s.partnerId}:${s.allocations.map((x) => x.invoiceId).join(',')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

/** Sugjerimi që konfirmohet automatikisht: pikë të larta dhe pa një alternativë po aq të fortë. */
export function autoPick(s: Suggestion[]) {
  const [a, b] = s;
  if (!a || a.score < AUTO_SCORE) return undefined;
  if (b && b.score >= a.score - 5 && b.score >= AUTO_SCORE) return undefined;
  return a;
}
