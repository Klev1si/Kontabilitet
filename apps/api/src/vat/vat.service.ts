import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { eq, sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { businesses } from '../db/schema';
import { vatActiveOn } from '../common/vat-status';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';
import { buildBooks, buildForm, PURCHASE_COLUMNS, SALES_COLUMNS, type EdiLine } from './edi';

export type BookKind = 'sales' | 'purchase';

/** Një rresht në librin e shitjeve ose blerjeve. Shumat janë me shenjë: anulimi del negativ. */
export type BookRow = {
  /** Fatura, deklarata doganore (vetëm blerje), kuponët fiskalë të një dite (vetëm shitje) ose nota e kreditit */
  documentType: 'invoice' | 'customs' | 'fiscal' | 'credit_note';
  documentId: string;
  event: 'issued' | 'cancelled';
  bookDate: string;
  invoiceDate: string;
  number: string;
  partnerName: string;
  partnerNui: string | null;
  partnerVatNumber: string | null;
  net18: string;
  vat18: string;
  net8: string;
  vat8: string;
  /** Furnizime me normë 0% (me të drejtë zbritjeje, p.sh. eksporti) */
  net0: string;
  /** Furnizime të liruara nga TVSH (pa të drejtë zbritjeje); te shitjet pa TVSH dhe kuponët me kodin A */
  netExempt: string;
  totalNet: string;
  totalVat: string;
  /** Blerjet: TVSH që nuk zbritet (biznes jashtë TVSH-së ose rresht i pazbritshëm); është pjesë e totalVat */
  nonDeductibleVat: string;
  /** Pjesa 18% dhe 8% e TVSH-së së pazbritshme */
  nonDeductibleVat18: string;
  nonDeductibleVat8: string;
  total: string;
};

const AMOUNT_KEYS = ['net18', 'vat18', 'net8', 'vat8', 'net0', 'netExempt', 'totalNet', 'totalVat', 'nonDeductibleVat', 'nonDeductibleVat18', 'nonDeductibleVat8', 'total'] as const;
/** Kolonat e CSV-së (TVSH e pazbritshme vetëm si gjithsej) */
const CSV_KEYS = ['net18', 'vat18', 'net8', 'vat8', 'net0', 'netExempt', 'totalNet', 'totalVat', 'nonDeductibleVat', 'total'] as const;
type Totals = Record<(typeof AMOUNT_KEYS)[number], string>;

/** Shifrat e TVSH-së të një muaji (për bartjen e tepricës). */
type MonthVat = { output: Decimal; input: Decimal };
const ymKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const nextMonth = (y: number, m: number) => (m === 12 ? { year: y + 1, month: 1 } : { year: y, month: m + 1 });

export type VatDeclarationRef = {
  id: string; filedOn: string; reference: string | null; amount: string; carriedOut: string; refundRequested: boolean;
  snapshot: { outputVat: string; inputVat: string; carriedIn: string; netVat: string };
};

export function periodBounds(year: number, month: number) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const to = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
  // Afati i deklaratës: data 20 e muajit pasues
  const due = month === 12 ? `${year + 1}-01-20` : `${year}-${String(month + 1).padStart(2, '0')}-20`;
  return { from, to, due };
}

/** Lloji i rreshtit në libër (CSV, Excel/PDF). */
export function bookRowLabel(r: Pick<BookRow, 'documentType' | 'event'>) {
  if (r.documentType === 'credit_note') return r.event === 'cancelled' ? 'Anulim i notës së kreditit' : 'Notë krediti';
  if (r.event === 'cancelled') return 'Anulim';
  return r.documentType === 'customs' ? 'Deklaratë doganore' : r.documentType === 'fiscal' ? 'Kuponë fiskalë' : 'Faturë';
}

function sumRows(rows: BookRow[]): Totals {
  const t = Object.fromEntries(AMOUNT_KEYS.map((k) => [k, new Decimal(0)])) as Record<(typeof AMOUNT_KEYS)[number], Decimal>;
  for (const r of rows) for (const k of AMOUNT_KEYS) t[k] = t[k].plus(r[k]);
  return Object.fromEntries(AMOUNT_KEYS.map((k) => [k, t[k].toFixed(2)])) as Totals;
}

@Injectable()
export class VatService {
  constructor(private readonly dbs: DbService) {}

  /**
   * Librat e TVSH-së dhe përmbledhja për një muaj.
   * Fatura hyn në muajin e lëshimit; nëse anulohet në një muaj tjetër, del me minus në muajin e anulimit
   * (data e stornos), kështu muajt e deklaruar nuk ndryshojnë.
   */
  period(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.periodTx(tx, ctx, year, month));
  }

  async periodTx(tx: Tx, ctx: BusinessContext, year: number, month: number) {
    const { from, to, due } = periodBounds(year, month);
    const [biz] = await tx.select({
      vatRegistered: businesses.vatRegistered, vatRegisteredFrom: businesses.vatRegisteredFrom, name: businesses.name, nui: businesses.nui, vatNumber: businesses.vatNumber,
    }).from(businesses).where(eq(businesses.id, ctx.businessId));
    const sales = await this.book(tx, 'sales', from, to);
    const purchases = await this.book(tx, 'purchase', from, to);
    const st = sumRows(sales);
    const pt = sumRows(purchases);

    // TVSH e zbritshme: vetëm pjesa që zbritet (biznesi pa TVSH e ka në kosto, po ashtu rreshtat e pazbritshëm).
    const inputVat = new Decimal(pt.totalVat).minus(pt.nonDeductibleVat);
    const outputVat = new Decimal(st.totalVat);
    const carry = await this.carriedIn(tx, year, month);
    const net = outputVat.minus(inputVat).minus(carry.amount);

    const importVat = purchases
      .filter((r) => r.documentType === 'customs')
      .reduce((a, r) => a.plus(r.totalVat).minus(r.nonDeductibleVat), new Decimal(0));

    const ledger = await this.ledgerMovement(tx, from, to);
    const checks = [
      { account: CONTROL_ACCOUNTS.vatPayable, label: 'TVSH e pagueshme (2200)', ledger: ledger.vatPayable, books: outputVat.toFixed(2) },
      { account: CONTROL_ACCOUNTS.vatDeductible, label: 'TVSH e zbritshme (1400)', ledger: ledger.vatDeductible, books: inputVat.toFixed(2) },
    ].map((c) => ({ ...c, difference: new Decimal(c.ledger).minus(c.books).toFixed(2) }));

    const summary = {
      taxable18: st.net18, outputVat18: st.vat18,
      taxable8: st.net8, outputVat8: st.vat8,
      /** Furnizime 0% (me të drejtë zbritjeje) */
      zeroRated: st.net0,
      /** Furnizime të liruara (pa të drejtë zbritjeje) */
      exempt: st.netExempt,
      outputVat: outputVat.toFixed(2),
      purchasesNet: pt.totalNet,
      purchasesZeroRated: pt.net0,
      purchasesExempt: pt.netExempt,
      inputVat18: new Decimal(pt.vat18).minus(pt.nonDeductibleVat18).toFixed(2),
      inputVat8: new Decimal(pt.vat8).minus(pt.nonDeductibleVat8).toFixed(2),
      /** TVSH e paguar në doganë (pjesë e inputVat) */
      importVat: importVat.toFixed(2),
      inputVat: inputVat.toFixed(2),
      /** TVSH e blerjeve që nuk zbritet (është në kosto) */
      nonDeductibleVat: pt.nonDeductibleVat,
      /** Teprica e bartur nga muaji i kaluar */
      carriedIn: carry.amount.toFixed(2),
      carriedInSource: carry.source,
      /** Pozitiv: për pagesë. Negativ: tepricë (kredi) që bartet ose kërkohet të kthehet. */
      netVat: net.toFixed(2),
      payable: net.gt(0) ? net.toFixed(2) : '0.00',
      credit: net.lt(0) ? net.neg().toFixed(2) : '0.00',
    };

    const declaration = await this.filed(tx, year, month);
    const changed = declaration
      ? ['outputVat', 'inputVat', 'carriedIn'].some((k) => !new Decimal(summary[k as 'outputVat']).eq(declaration.snapshot[k as 'outputVat'] ?? '0'))
      : false;

    return {
      business: { ...biz, vatActive: vatActiveOn(biz, to) },
      period: { year, month, from, to, due },
      sales: { rows: sales, totals: st },
      purchases: { rows: purchases, totals: pt },
      summary,
      /** Deklarata e dorëzuar e muajit; `changedSinceFiling`: librat ndryshuan pas dorëzimit (duhet deklaratë korrigjuese) */
      declaration: declaration ? { ...declaration, changedSinceFiling: changed } : null,
      ledgerCheck: { ok: checks.every((c) => new Decimal(c.difference).isZero()), accounts: checks },
    };
  }

  private async filed(tx: Tx, year: number, month: number): Promise<VatDeclarationRef | null> {
    const r = await tx.execute<VatDeclarationRef>(sql`
      select id, filed_on::text as "filedOn", reference, amount::text, carried_out::text as "carriedOut", refund_requested as "refundRequested", snapshot
        from tax_declarations where kind = 'vat' and status = 'filed' and year = ${year} and month = ${month}`);
    return r.rows[0] ?? null;
  }

  /**
   * Teprica që hyn në muajin: nga deklarata e fundit e dorëzuar para tij (teprica e saj e bartur), pastaj muaj pas muaji
   * me shifrat e librave deri te muaji i kaluar. Pa deklaratë të dorëzuar, nis nga muaji i parë me lëvizje TVSH-je.
   * Kur për një muaj kërkohet rimbursim, teprica e tij nuk bartet.
   */
  private async carriedIn(tx: Tx, year: number, month: number): Promise<{ amount: Decimal; source: 'declaration' | 'books' | 'none' }> {
    const target = ymKey(year, month);
    const last = (await tx.execute<{ year: number; month: number; carriedOut: string }>(sql`
      select year, month, carried_out::text as "carriedOut" from tax_declarations
       where kind = 'vat' and status = 'filed' and (year * 100 + month) < ${year * 100 + month}
       order by year desc, month desc limit 1`)).rows[0];

    let carry = new Decimal(last?.carriedOut ?? 0);
    let cur = last ? nextMonth(last.year, last.month) : null;
    const prevEnd = periodBounds(month === 1 ? year - 1 : year, month === 1 ? 12 : month - 1).to;
    const months = await this.monthlyTotals(tx, cur ? `${ymKey(cur.year, cur.month)}-01` : '1900-01-01', prevEnd);
    if (!cur) {
      const first = [...months.keys()].sort()[0];
      if (!first) return { amount: new Decimal(0), source: 'none' };
      cur = { year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)) };
    }
    let fromBooks = false;
    while (ymKey(cur.year, cur.month) < target) {
      const m = months.get(ymKey(cur.year, cur.month));
      const net = (m ? m.output.minus(m.input) : new Decimal(0)).minus(carry);
      carry = net.lt(0) ? net.neg() : new Decimal(0);
      fromBooks = true;
      cur = nextMonth(cur.year, cur.month);
    }
    return { amount: carry, source: fromBooks ? 'books' : last ? 'declaration' : 'none' };
  }

  /** TVSH e llogaritur dhe e zbritshme sipas muajit të regjistrimit në libra. */
  private async monthlyTotals(tx: Tx, from: string, to: string) {
    const out = new Map<string, MonthVat>();
    if (from > to) return out;
    const add = (rows: BookRow[], sales: boolean) => {
      for (const r of rows) {
        const k = r.bookDate.slice(0, 7);
        const cur = out.get(k) ?? { output: new Decimal(0), input: new Decimal(0) };
        if (sales) cur.output = cur.output.plus(r.totalVat);
        else cur.input = cur.input.plus(r.totalVat).minus(r.nonDeductibleVat);
        out.set(k, cur);
      }
    };
    add(await this.book(tx, 'sales', from, to), true);
    add(await this.book(tx, 'purchase', from, to), false);
    return out;
  }

  /** CSV për Excel: ndarës ";", presje dhjetore, UTF-8 me BOM. */
  async csv(ctx: BusinessContext, year: number, month: number, kind: BookKind) {
    const p = await this.period(ctx, year, month);
    const book = kind === 'sales' ? p.sales : p.purchases;
    const header = [
      'Nr.', 'Data e regjistrimit', 'Data e dokumentit', 'Nr. i dokumentit', 'Lloji',
      kind === 'sales' ? 'Blerësi' : 'Shitësi', 'NUI', 'Nr. TVSH',
      'Baza 18%', 'TVSH 18%', 'Baza 8%', 'TVSH 8%', 'Baza 0%', 'Të liruara', 'Gjithsej baza', 'Gjithsej TVSH', 'TVSH e pazbritshme', 'Totali',
    ];
    const n = (v: string) => v.replace('.', ',');
    const cell = (v: string | null | number) => {
      const s = v === null ? '' : String(v);
      return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const lines = [header.map(cell).join(';')];
    book.rows.forEach((r, i) => {
      lines.push([
        i + 1, r.bookDate, r.invoiceDate, r.number,
        bookRowLabel(r),
        r.partnerName, r.partnerNui, r.partnerVatNumber,
        ...CSV_KEYS.map((k) => n(r[k])),
      ].map(cell).join(';'));
    });
    lines.push(['', '', '', '', '', 'Gjithsej', '', '', ...CSV_KEYS.map((k) => n(book.totals[k]))].map(cell).join(';'));
    const name = `${kind === 'sales' ? 'libri-shitjeve' : 'libri-blerjeve'}-${year}-${String(month).padStart(2, '0')}.csv`;
    return { name, body: '﻿' + lines.join('\r\n') + '\r\n' };
  }

  /**
   * Librat dhe formulari TV në renditjen e kutive të ATK-së (për ngarkim në EDI). Shifrat vijnë nga të njëjtat
   * dokumente si librat në ekran; ndryshon vetëm vendosja (p.sh. notat e kreditit kalojnë te libri tjetër).
   */
  edi(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await this.periodTx(tx, ctx, year, month);
      const lines = await this.ediLines(tx, p.period.from, p.period.to);
      const books = buildBooks(lines, p.period.to);
      const refund = p.declaration?.refundRequested ?? false;
      const form = buildForm(books.sales.totals, books.purchases.totals, p.summary.carriedIn, refund);
      const warnings = [...books.warnings];
      // EDI e llogarit TVSH-në nga baza; me rrumbullakim për rresht, totali i librave mund të ndryshojë me disa cent.
      const ours = new Decimal(p.summary.outputVat).minus(p.summary.inputVat);
      const theirs = new Decimal(form.boxes['30']).minus(form.boxes['67']);
      if (!ours.minus(theirs).abs().lte(0.05)) {
        warnings.push(`TVSH neto sipas formularit (${theirs.toFixed(2)} €) ndryshon nga librat (${ours.toFixed(2)} €). Kontrolloni rreshtat me TVSH të ndryshuar me dorë.`);
      }
      return {
        business: p.business, period: p.period, declaration: p.declaration,
        sales: { columns: SALES_COLUMNS, ...books.sales },
        purchases: { columns: PURCHASE_COLUMNS, ...books.purchases },
        form, warnings,
      };
    });
  }

  private async ediLines(tx: Tx, from: string, to: string): Promise<EdiLine[]> {
    const r = await tx.execute<EdiLine>(sql`
      with inv as (
        select i.id, i.kind, i.number, i.partner_id, i.issue_date as book_date, 1 as sign, 'issued' as event
          from invoices i
         where i.status in ('issued', 'cancelled') and not i.opening and i.issue_date between ${from}::date and ${to}::date
        union all
        select i.id, i.kind, i.number, i.partner_id, je.date, -1, 'cancelled'
          from invoices i join journal_entries je on je.id = i.reversal_entry_id
         where i.status = 'cancelled' and not i.opening and je.date between ${from}::date and ${to}::date
      ),
      cn as (
        select n.id, n.kind, n.number, n.partner_id, n.issue_date as book_date, 1 as sign, 'issued' as event
          from credit_notes n where n.issue_date between ${from}::date and ${to}::date
        union all
        select n.id, n.kind, n.number, n.partner_id, je.date, -1, 'cancelled'
          from credit_notes n join journal_entries je on je.id = n.reversal_entry_id
         where n.status = 'cancelled' and je.date between ${from}::date and ${to}::date
      ),
      cu as (
        select c.*, c.date as book_date, 1 as sign, 'issued' as event
          from customs_declarations c where c.date between ${from}::date and ${to}::date
        union all
        select c.*, je.date, -1, 'cancelled'
          from customs_declarations c join journal_entries je on je.id = c.reversal_entry_id
         where c.status = 'cancelled' and je.date between ${from}::date and ${to}::date
      )
      select case when d.kind = 'sales' then 'sales_invoice' else 'purchase_invoice' end as source, d.id::text as "docId", d.event, d.sign,
             d.book_date::text as "bookDate", d.number, p.name as "partnerName", p.nui as "partnerNui", p.personal_number as "partnerPersonalNumber",
             p.vat_number as "partnerVatNumber", p.country as "partnerCountry", l.vat_rate::float8 as rate, l.vat_exempt as exempt,
             l.vat_deductible as deductible, l.net::text as net, a.code as "accountCode", l.item_id is not null as "hasItem"
        from inv d join partners p on p.id = d.partner_id join invoice_lines l on l.invoice_id = d.id join accounts a on a.id = l.account_id
      union all
      select case when d.kind = 'sales' then 'sales_credit' else 'purchase_credit' end, d.id::text, d.event, d.sign,
             d.book_date::text, d.number, p.name, p.nui, p.personal_number, p.vat_number, p.country, l.vat_rate::float8, l.vat_exempt,
             l.vat_deductible, l.net::text, a.code, l.item_id is not null
        from cn d join partners p on p.id = d.partner_id join credit_note_lines l on l.credit_note_id = d.id join accounts a on a.id = l.account_id
      union all
      select 'customs', c.id::text, c.event, c.sign, c.book_date::text, c.number, 'Dogana e Kosovës', null, null, null, 'XK',
             x.rate, false, c.vat_deductible, x.base::text, a.code, false
        from cu c join accounts a on a.id = c.cost_account_id
        cross join lateral (values (18::float8, c.vat_base_18), (8::float8, c.vat_base_8)) x(rate, base)
       where x.base <> 0
      union all
      select 'fiscal', f.date::text, 'issued', 1, f.date::text,
             'Kuponë fiskalë ' || to_char(f.date, 'DD.MM.YYYY'), 'Konsumatorë finalë', null, null, null, 'XK',
             case when g->>'tax' in ('18', '8') then (g->>'tax')::float8 else 0 end, g->>'tax' = 'exempt', true,
             sum(case when f.type = 'sale' then 1 else -1 end * (g->>'net')::numeric)::text, null, false
        from fiscal_coupons f, jsonb_array_elements(f.tax_groups) g
       where f.date between ${from}::date and ${to}::date
       group by f.date, g->>'tax'`);
    return r.rows.map((x) => ({ ...x, sign: Number(x.sign) as 1 | -1, rate: Number(x.rate) }));
  }

  private async book(tx: Tx, kind: BookKind, from: string, to: string): Promise<BookRow[]> {
    const r = await tx.execute<BookRow>(sql`
      with docs as (
        select i.id, i.number, i.issue_date, i.partner_id, i.issue_date as book_date, 1 as sign, 'issued' as event
          from invoices i
         where i.kind = ${kind} and i.status in ('issued', 'cancelled') and not i.opening
           and i.issue_date between ${from}::date and ${to}::date
        union all
        select i.id, i.number, i.issue_date, i.partner_id, je.date as book_date, -1 as sign, 'cancelled' as event
          from invoices i
          join journal_entries je on je.id = i.reversal_entry_id
         where i.kind = ${kind} and i.status = 'cancelled' and not i.opening
           and je.date between ${from}::date and ${to}::date
      ),
      invoice_rows as (
        select 'invoice' as "documentType", d.id::text as "documentId", d.event, d.book_date as book_date, d.issue_date as doc_date, d.number,
               p.name as "partnerName", p.nui as "partnerNui", p.vat_number as "partnerVatNumber",
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 18), 0) as net18,
               d.sign * coalesce(sum(l.vat) filter (where l.vat_rate = 18), 0) as vat18,
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 8), 0) as net8,
               d.sign * coalesce(sum(l.vat) filter (where l.vat_rate = 8), 0) as vat8,
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 0 and not l.vat_exempt), 0) as net0,
               d.sign * coalesce(sum(l.net) filter (where l.vat_exempt), 0) as net_exempt,
               d.sign * coalesce(sum(l.net), 0) as total_net,
               d.sign * coalesce(sum(l.vat), 0) as total_vat,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible), 0) as nd_vat,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible and l.vat_rate = 18), 0) as nd_vat18,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible and l.vat_rate = 8), 0) as nd_vat8,
               d.sign * coalesce(sum(l.total), 0) as total
          from docs d
          join partners p on p.id = d.partner_id
          join invoice_lines l on l.invoice_id = d.id
         group by d.id, d.event, d.book_date, d.issue_date, d.number, d.sign, p.name, p.nui, p.vat_number
      ),
      -- Notat e kreditit (tonat te shitjet, të furnitorëve te blerjet): ulin bazën dhe TVSH-në në muajin e notës (minus);
      -- anulimi i tyre e kthen (plus).
      credit_docs as (
        select n.id, n.number, n.issue_date, n.partner_id, n.issue_date as book_date, -1 as sign, 'issued' as event
          from credit_notes n
         where n.kind = ${kind} and n.issue_date between ${from}::date and ${to}::date
        union all
        select n.id, n.number, n.issue_date, n.partner_id, je.date as book_date, 1 as sign, 'cancelled' as event
          from credit_notes n
          join journal_entries je on je.id = n.reversal_entry_id
         where n.kind = ${kind} and n.status = 'cancelled' and je.date between ${from}::date and ${to}::date
      ),
      credit_rows as (
        select 'credit_note' as "documentType", d.id::text as "documentId", d.event, d.book_date as book_date, d.issue_date as doc_date, d.number,
               p.name as "partnerName", p.nui as "partnerNui", p.vat_number as "partnerVatNumber",
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 18), 0) as net18,
               d.sign * coalesce(sum(l.vat) filter (where l.vat_rate = 18), 0) as vat18,
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 8), 0) as net8,
               d.sign * coalesce(sum(l.vat) filter (where l.vat_rate = 8), 0) as vat8,
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 0 and not l.vat_exempt), 0) as net0,
               d.sign * coalesce(sum(l.net) filter (where l.vat_exempt), 0) as net_exempt,
               d.sign * coalesce(sum(l.net), 0) as total_net,
               d.sign * coalesce(sum(l.vat), 0) as total_vat,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible), 0) as nd_vat,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible and l.vat_rate = 18), 0) as nd_vat18,
               d.sign * coalesce(sum(l.vat) filter (where not l.vat_deductible and l.vat_rate = 8), 0) as nd_vat8,
               d.sign * coalesce(sum(l.total), 0) as total
          from credit_docs d
          join partners p on p.id = d.partner_id
          join credit_note_lines l on l.credit_note_id = d.id
         group by d.id, d.event, d.book_date, d.issue_date, d.number, d.sign, p.name, p.nui, p.vat_number
      ),
      -- Importi: TVSH e paguar në doganë hyn në librin e blerjeve në muajin e deklaratës.
      customs_docs as (
        select c.*, c.date as book_date, 1 as sign, 'issued' as event
          from customs_declarations c
         where ${kind} = 'purchase' and c.date between ${from}::date and ${to}::date
        union all
        select c.*, je.date as book_date, -1 as sign, 'cancelled' as event
          from customs_declarations c
          join journal_entries je on je.id = c.reversal_entry_id
         where ${kind} = 'purchase' and c.status = 'cancelled' and je.date between ${from}::date and ${to}::date
      ),
      customs_rows as (
        select 'customs' as "documentType", c.id::text as "documentId", c.event, c.book_date, c.date as doc_date, c.number,
               'Dogana e Kosovës' as "partnerName", null::text as "partnerNui", null::text as "partnerVatNumber",
               c.sign * c.vat_base_18 as net18, c.sign * c.vat_18 as vat18,
               c.sign * c.vat_base_8 as net8, c.sign * c.vat_8 as vat8,
               0::numeric as net0, 0::numeric as net_exempt,
               c.sign * (c.vat_base_18 + c.vat_base_8) as total_net,
               c.sign * (c.vat_18 + c.vat_8) as total_vat,
               case when c.vat_deductible then 0 else c.sign * (c.vat_18 + c.vat_8) end as nd_vat,
               case when c.vat_deductible then 0 else c.sign * c.vat_18 end as nd_vat18,
               case when c.vat_deductible then 0 else c.sign * c.vat_8 end as nd_vat8,
               c.sign * (c.vat_base_18 + c.vat_base_8 + c.vat_18 + c.vat_8) as total
          from customs_docs c
      ),
      -- Kuponët fiskalë: një rresht për ditë te konsumatorët finalë; anulimet dhe kthimet me minus në ditën e tyre.
      fiscal_groups as (
        select f.date, case when f.type = 'sale' then 1 else -1 end as sign, g->>'tax' as tax,
               (g->>'net')::numeric as net, (g->>'vat')::numeric as vat
          from fiscal_coupons f, jsonb_array_elements(f.tax_groups) g
         where ${kind} = 'sales' and f.date between ${from}::date and ${to}::date
      ),
      fiscal_rows as (
        select 'fiscal' as "documentType", g.date::text as "documentId", 'issued' as event, g.date as book_date, g.date as doc_date,
               'Kuponë fiskalë (' || (select count(*) from fiscal_coupons f where f.date = g.date) || ')' as number,
               'Konsumatorë finalë' as "partnerName", null::text as "partnerNui", null::text as "partnerVatNumber",
               coalesce(sum(g.sign * g.net) filter (where g.tax = '18'), 0) as net18,
               coalesce(sum(g.sign * g.vat) filter (where g.tax = '18'), 0) as vat18,
               coalesce(sum(g.sign * g.net) filter (where g.tax = '8'), 0) as net8,
               coalesce(sum(g.sign * g.vat) filter (where g.tax = '8'), 0) as vat8,
               coalesce(sum(g.sign * g.net) filter (where g.tax = '0'), 0) as net0,
               coalesce(sum(g.sign * g.net) filter (where g.tax = 'exempt'), 0) as net_exempt,
               sum(g.sign * g.net) as total_net, sum(g.sign * g.vat) as total_vat,
               0::numeric as nd_vat, 0::numeric as nd_vat18, 0::numeric as nd_vat8, sum(g.sign * (g.net + g.vat)) as total
          from fiscal_groups g
         group by g.date
      )
      select "documentType", "documentId", event, book_date::text as "bookDate", doc_date::text as "invoiceDate", number,
             "partnerName", "partnerNui", "partnerVatNumber",
             net18::numeric(18,2)::text as "net18", vat18::numeric(18,2)::text as "vat18",
             net8::numeric(18,2)::text as "net8", vat8::numeric(18,2)::text as "vat8",
             net0::numeric(18,2)::text as "net0", net_exempt::numeric(18,2)::text as "netExempt", total_net::numeric(18,2)::text as "totalNet",
             total_vat::numeric(18,2)::text as "totalVat", nd_vat::numeric(18,2)::text as "nonDeductibleVat",
             nd_vat18::numeric(18,2)::text as "nonDeductibleVat18", nd_vat8::numeric(18,2)::text as "nonDeductibleVat8", total::numeric(18,2)::text as "total"
        from (select * from invoice_rows union all select * from credit_rows union all select * from customs_rows union all select * from fiscal_rows) x
       order by book_date, event desc, "documentType" desc, number`);
    return r.rows;
  }

  /**
   * Lëvizja neto e llogarive të TVSH-së në libër (vetëm regjistrimet e postuara).
   * Pa gjendjen fillestare (saldot e vjetra) dhe pa pagesat nga banka (pagesa e TVSH-së në ATK
   * mbyll detyrimin, nuk është TVSH e muajit); as stornot e tyre.
   */
  private async ledgerMovement(tx: Tx, from: string, to: string) {
    const r = await tx.execute<{ code: string; amount: string }>(sql`
      select a.code,
             coalesce(sum(case when a.code = ${CONTROL_ACCOUNTS.vatDeductible} then l.debit - l.credit else l.credit - l.debit end), 0)
               ::numeric(18,2)::text as amount
        from accounts a
        left join journal_lines l on l.account_id = a.id
        left join journal_entries e on e.id = l.entry_id
       where a.code in (${CONTROL_ACCOUNTS.vatPayable}, ${CONTROL_ACCOUNTS.vatDeductible})
         and (l.id is null or (e.status = 'posted' and e.date between ${from}::date and ${to}::date
              and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) not in ('opening', 'bank')))
       group by a.code`);
    const by = new Map(r.rows.map((x) => [x.code, new Decimal(x.amount)]));
    return {
      vatPayable: (by.get(CONTROL_ACCOUNTS.vatPayable) ?? new Decimal(0)).toFixed(2),
      // 1400 është aset: lëvizja llogaritet debi - kredi
      vatDeductible: (by.get(CONTROL_ACCOUNTS.vatDeductible) ?? new Decimal(0)).toFixed(2),
    };
  }
}
