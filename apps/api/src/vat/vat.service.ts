import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { eq, sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { businesses } from '../db/schema';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';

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
  net0: string;
  totalNet: string;
  totalVat: string;
  total: string;
};

const AMOUNT_KEYS = ['net18', 'vat18', 'net8', 'vat8', 'net0', 'totalNet', 'totalVat', 'total'] as const;
type Totals = Record<(typeof AMOUNT_KEYS)[number], string>;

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
    const { from, to, due } = periodBounds(year, month);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [biz] = await tx.select({ vatRegistered: businesses.vatRegistered, name: businesses.name, nui: businesses.nui, vatNumber: businesses.vatNumber })
        .from(businesses).where(eq(businesses.id, ctx.businessId));
      const sales = await this.book(tx, 'sales', from, to);
      const purchases = await this.book(tx, 'purchase', from, to);
      const st = sumRows(sales);
      const pt = sumRows(purchases);

      // Biznesi pa TVSH nuk ka TVSH të zbritshme: ajo është në kosto.
      const inputVat = biz.vatRegistered ? new Decimal(pt.totalVat) : new Decimal(0);
      const outputVat = new Decimal(st.totalVat);
      const net = outputVat.minus(inputVat);

      const importVat = purchases
        .filter((r) => r.documentType === 'customs')
        .reduce((a, r) => a.plus(r.totalVat), new Decimal(0));

      const ledger = await this.ledgerMovement(tx, from, to);
      const checks = [
        { account: CONTROL_ACCOUNTS.vatPayable, label: 'TVSH e pagueshme (2200)', ledger: ledger.vatPayable, books: outputVat.toFixed(2) },
        { account: CONTROL_ACCOUNTS.vatDeductible, label: 'TVSH e zbritshme (1400)', ledger: ledger.vatDeductible, books: inputVat.toFixed(2) },
      ].map((c) => ({ ...c, difference: new Decimal(c.ledger).minus(c.books).toFixed(2) }));

      return {
        business: biz,
        period: { year, month, from, to, due },
        sales: { rows: sales, totals: st },
        purchases: { rows: purchases, totals: pt },
        summary: {
          taxable18: st.net18, outputVat18: st.vat18,
          taxable8: st.net8, outputVat8: st.vat8,
          zeroRated: st.net0,
          outputVat: outputVat.toFixed(2),
          purchasesNet: pt.totalNet,
          inputVat18: biz.vatRegistered ? pt.vat18 : '0.00',
          inputVat8: biz.vatRegistered ? pt.vat8 : '0.00',
          /** TVSH e paguar në doganë (pjesë e inputVat) */
          importVat: biz.vatRegistered ? importVat.toFixed(2) : '0.00',
          inputVat: inputVat.toFixed(2),
          /** Pozitiv: për pagesë. Negativ: tepricë (kredi) që bartet. */
          netVat: net.toFixed(2),
          payable: net.gt(0) ? net.toFixed(2) : '0.00',
          credit: net.lt(0) ? net.neg().toFixed(2) : '0.00',
        },
        ledgerCheck: { ok: checks.every((c) => new Decimal(c.difference).isZero()), accounts: checks },
      };
    });
  }

  /** CSV për Excel: ndarës ";", presje dhjetore, UTF-8 me BOM. */
  async csv(ctx: BusinessContext, year: number, month: number, kind: BookKind) {
    const p = await this.period(ctx, year, month);
    const book = kind === 'sales' ? p.sales : p.purchases;
    const header = [
      'Nr.', 'Data e regjistrimit', 'Data e dokumentit', 'Nr. i dokumentit', 'Lloji',
      kind === 'sales' ? 'Blerësi' : 'Shitësi', 'NUI', 'Nr. TVSH',
      'Baza 18%', 'TVSH 18%', 'Baza 8%', 'TVSH 8%', 'Baza 0%', 'Gjithsej baza', 'Gjithsej TVSH', 'Totali',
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
        ...AMOUNT_KEYS.map((k) => n(r[k])),
      ].map(cell).join(';'));
    });
    lines.push(['', '', '', '', '', 'Gjithsej', '', '', ...AMOUNT_KEYS.map((k) => n(book.totals[k]))].map(cell).join(';'));
    const name = `${kind === 'sales' ? 'libri-shitjeve' : 'libri-blerjeve'}-${year}-${String(month).padStart(2, '0')}.csv`;
    return { name, body: '﻿' + lines.join('\r\n') + '\r\n' };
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
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 0), 0) as net0,
               d.sign * coalesce(sum(l.net), 0) as total_net,
               d.sign * coalesce(sum(l.vat), 0) as total_vat,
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
               d.sign * coalesce(sum(l.net) filter (where l.vat_rate = 0), 0) as net0,
               d.sign * coalesce(sum(l.net), 0) as total_net,
               d.sign * coalesce(sum(l.vat), 0) as total_vat,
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
               0::numeric as net0,
               c.sign * (c.vat_base_18 + c.vat_base_8) as total_net,
               c.sign * (c.vat_18 + c.vat_8) as total_vat,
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
               coalesce(sum(g.sign * g.net) filter (where g.tax in ('0', 'exempt')), 0) as net0,
               sum(g.sign * g.net) as total_net, sum(g.sign * g.vat) as total_vat, sum(g.sign * (g.net + g.vat)) as total
          from fiscal_groups g
         group by g.date
      )
      select "documentType", "documentId", event, book_date::text as "bookDate", doc_date::text as "invoiceDate", number,
             "partnerName", "partnerNui", "partnerVatNumber",
             net18::numeric(18,2)::text as "net18", vat18::numeric(18,2)::text as "vat18",
             net8::numeric(18,2)::text as "net8", vat8::numeric(18,2)::text as "vat8",
             net0::numeric(18,2)::text as "net0", total_net::numeric(18,2)::text as "totalNet",
             total_vat::numeric(18,2)::text as "totalVat", total::numeric(18,2)::text as "total"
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
