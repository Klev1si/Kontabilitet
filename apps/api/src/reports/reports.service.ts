import { BadRequestException, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { eq, sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { businesses } from '../db/schema';
import { buildEdiBook, ediFileName, ediXlsx, type EdiKind } from './edi-book';

type AccountRow = { id: string; code: string; name: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; debit: string; credit: string };
type Line = { id: string; code: string; name: string; amount: string };

const D = (v: Decimal.Value) => new Decimal(v);
const sum = (lines: Line[]) => lines.reduce((s, l) => s.plus(l.amount), D(0));

/**
 * Raportet financiare nga regjistrimet e postuara.
 * Shenja: të hyrat, detyrimet dhe kapitali tregohen me kredi − debi; asetet dhe shpenzimet me debi − kredi.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly dbs: DbService) {}

  /** `withoutClosing`: pa regjistrimet e mbylljes së vitit, që pasqyra e të ardhurave të tregojë veprimtarinë. */
  private async balances(tx: Tx, from: string | null, to: string | null, withoutClosing = false) {
    const r = await tx.execute<AccountRow>(sql`
      select a.id, a.code, a.name, a.type,
             coalesce(sum(l.debit), 0)::text as debit,
             coalesce(sum(l.credit), 0)::text as credit
        from accounts a
        join journal_lines l on l.account_id = a.id
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
       where (${from}::date is null or e.date >= ${from}::date)
         and (${to}::date is null or e.date <= ${to}::date)
         and (not ${withoutClosing} or e.source not in ('year_close', 'year_close_reversal'))
       group by a.id, a.code, a.name, a.type
       order by a.code`);
    return r.rows;
  }

  private section(rows: AccountRow[], type: AccountRow['type']): Line[] {
    const creditNormal = type === 'revenue' || type === 'liability' || type === 'equity';
    return rows
      .filter((r) => r.type === type)
      .map((r) => {
        const amt = creditNormal ? D(r.credit).minus(r.debit) : D(r.debit).minus(r.credit);
        return { id: r.id, code: r.code, name: r.name, amount: amt.toFixed(2) };
      })
      .filter((l) => !D(l.amount).isZero());
  }

  /** Pasqyra e të ardhurave (fitimi ose humbja) për periudhën from–to. */
  incomeStatement(ctx: BusinessContext, from?: string, to?: string) {
    if (from && to && from > to) throw new BadRequestException('Data "Nga" duhet të jetë para datës "Deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await this.balances(tx, from ?? null, to ?? null, true);
      const revenue = this.section(rows, 'revenue');
      const expenses = this.section(rows, 'expense');
      const totalRevenue = sum(revenue);
      const totalExpenses = sum(expenses);
      return {
        from: from ?? null, to: to ?? null,
        revenue, expenses,
        totalRevenue: totalRevenue.toFixed(2),
        totalExpenses: totalExpenses.toFixed(2),
        netResult: totalRevenue.minus(totalExpenses).toFixed(2),
      };
    });
  }

  /**
   * Bilanci (pasqyra e pozicionit financiar) më datën `asOf`.
   * Pas mbylljes së vitit fitimi është te 3200. Për vitet ende të pambyllura, rezultati i të hyrave dhe
   * shpenzimeve shfaqet si rresht i veçantë te kapitali: viti aktual dhe vitet e kaluara.
   */
  balanceSheet(ctx: BusinessContext, asOf: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await this.balances(tx, null, asOf);
      const yearStart = `${asOf.slice(0, 4)}-01-01`;
      const thisYear = await this.balances(tx, yearStart, asOf);
      const result = (rs: AccountRow[]) => sum(this.section(rs, 'revenue')).minus(sum(this.section(rs, 'expense')));
      const resultTotal = result(rows);
      const resultYear = result(thisYear);
      const resultPrior = resultTotal.minus(resultYear);

      const assets = this.section(rows, 'asset');
      const liabilities = this.section(rows, 'liability');
      const equity = this.section(rows, 'equity');
      if (!resultPrior.isZero()) equity.push({ id: 'result-prior', code: '', name: 'Rezultati i viteve të kaluara (pa u mbyllur)', amount: resultPrior.toFixed(2) });
      if (!resultYear.isZero()) equity.push({ id: 'result-year', code: '', name: `Fitimi (humbja) i vitit ${asOf.slice(0, 4)}`, amount: resultYear.toFixed(2) });

      const totalAssets = sum(assets);
      const totalLiabilities = sum(liabilities);
      const totalEquity = sum(equity);
      const totalLiabilitiesAndEquity = totalLiabilities.plus(totalEquity);
      return {
        asOf, assets, liabilities, equity,
        totalAssets: totalAssets.toFixed(2),
        totalLiabilities: totalLiabilities.toFixed(2),
        totalEquity: totalEquity.toFixed(2),
        totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toFixed(2),
        balanced: totalAssets.equals(totalLiabilitiesAndEquity),
      };
    });
  }

  /**
   * Libri i shitjeve ose i blerjeve sipas formatit të EDI-t (shih edi-book.ts). Merr faturat e lëshuara të
   * të dy llojeve, sepse kreditoret e lëshuara shkojnë te blerjet dhe ato të pranuara te shitjet.
   */
  vatBook(ctx: BusinessContext, kind: EdiKind, from: string, to: string) {
    if (from > to) throw new BadRequestException('Data "Nga" duhet të jetë para datës "Deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({ name: businesses.name, nui: businesses.nui, vatNumber: businesses.vatNumber, vatRegistered: businesses.vatRegistered })
        .from(businesses).where(eq(businesses.id, ctx.businessId));
      const r = await tx.execute<{
        id: string; kind: EdiKind; issue_date: string; number: string | null; is_credit_note: boolean; original_number: string | null;
        partner_name: string; partner_nui: string | null; partner_vat: string | null;
        vat_rate: number; edi_zero_code: string | null; investment: boolean; net: string; vat: string;
      }>(sql`
        select i.id, i.kind::text as kind, i.issue_date::text, i.number, i.is_credit_note, o.number as original_number,
               p.name as partner_name, p.nui as partner_nui, p.vat_number as partner_vat,
               l.vat_rate::int as vat_rate, l.edi_zero_code,
               (a.type = 'asset' and left(a.code, 2) in ('16', '17', '18', '19')) as investment,
               sum(l.net)::text as net, sum(l.vat)::text as vat
          from invoices i
          join partners p on p.id = i.partner_id
          left join invoices o on o.id = i.credit_note_of
          join invoice_lines l on l.invoice_id = i.id
          join accounts a on a.id = l.account_id
         where i.status = 'issued'
           and i.issue_date >= ${from}::date and i.issue_date <= ${to}::date
         group by i.id, p.id, o.number, l.vat_rate, l.edi_zero_code, a.type, investment
         order by i.issue_date, i.number, i.id`);
      const book = buildEdiBook(kind, r.rows.map((x) => ({
        invoiceId: x.id, invoiceKind: x.kind, isCreditNote: x.is_credit_note, date: x.issue_date, number: x.number,
        originalNumber: x.original_number, partnerName: x.partner_name, partnerNui: x.partner_nui, partnerVatNumber: x.partner_vat,
        vatRate: Number(x.vat_rate), ediZeroCode: x.edi_zero_code, investment: x.investment, net: x.net, vat: x.vat,
      })));
      return { kind, from, to, business: b, ...book };
    });
  }

  async vatBookXlsx(ctx: BusinessContext, kind: EdiKind, from: string, to: string) {
    const book = await this.vatBook(ctx, kind, from, to);
    return { fileName: ediFileName(kind, from), data: await ediXlsx(kind, to, book.rows) };
  }
}
