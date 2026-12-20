import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { WITHHOLDING_CATEGORIES, withholdingAnnualDue, withholdingCategory, withholdingDue } from '../common/withholding';
import { DbService, type Tx } from '../db/db.service';
import { WITHHOLDING_ACCOUNT } from '../invoices/invoices.service';

type Row = {
  invoiceId: string; number: string; date: string; status: 'issued' | 'cancelled'; partnerId: string; partnerName: string;
  nui: string | null; personalNumber: string | null; category: string; rate: string; base: string; amount: string;
};

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const label = (c: string) => withholdingCategory(c)?.label ?? c;

function csvCell(v: string | number | null) {
  const s = v === null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
const csv = (rows: (string | number | null)[][]) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
const n = (v: string) => v.replace('.', ',');

/**
 * Tatimi i mbajtur në burim: deklarata mujore (formulari WR në EDI, deri më 15 të muajit pasues)
 * dhe lista vjetore e pagesave sipas marrësit (deri më 31 janar).
 */
@Injectable()
export class WithholdingService {
  constructor(private readonly dbs: DbService) {}

  categories() {
    return WITHHOLDING_CATEGORIES.map((c) => ({ key: c.key, label: c.label, hint: c.hint, rate: c.rates.at(-1)!.rate, verified: c.verified }));
  }

  period(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await this.periodTx(tx, year, month);
      const [d] = (await tx.execute<{ id: string; filedOn: string; reference: string | null; amount: string; total: string }>(sql`
        select id, filed_on::text as "filedOn", reference, amount::text, snapshot->>'total' as total from tax_declarations
         where kind = 'withholding' and status = 'filed' and year = ${year} and month = ${month}`)).rows;
      return { ...p, declaration: d ? { id: d.id, filedOn: d.filedOn, reference: d.reference, amount: d.amount, changedSinceFiling: d.total !== p.total } : null };
    });
  }

  async periodTx(tx: Tx, year: number, month: number) {
    const from = `${year}-${pad(month)}-01`;
    const to = `${year}-${pad(month)}-${pad(lastDay(year, month))}`;
    {
      const all = await this.rows(tx, from, to);
      const rows = all.filter((r) => r.status === 'issued');
      const byCategory = new Map<string, { category: string; label: string; count: number; base: Decimal; amount: Decimal; rates: Set<string> }>();
      for (const r of rows) {
        const c = byCategory.get(r.category) ?? { category: r.category, label: label(r.category), count: 0, base: new Decimal(0), amount: new Decimal(0), rates: new Set() };
        c.count++;
        c.base = c.base.plus(r.base);
        c.amount = c.amount.plus(r.amount);
        c.rates.add(r.rate);
        byCategory.set(r.category, c);
      }
      const order = WITHHOLDING_CATEGORIES.map((c) => c.key as string);
      const total = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0));
      const account = await this.account(tx, from, to);
      return {
        year, month, from, to, due: withholdingDue(year, month),
        rows: rows.map((r) => ({ ...r, categoryLabel: label(r.category) })),
        byCategory: [...byCategory.values()]
          .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
          .map((c) => ({ category: c.category, label: c.label, count: c.count, rates: [...c.rates].sort(), base: c.base.toFixed(2), amount: c.amount.toFixed(2) })),
        total: total.toFixed(2),
        /** Faturat e muajit të anuluara më pas: nëse ishin deklaruar, duhet deklaratë korrigjuese */
        cancelled: all.filter((r) => r.status === 'cancelled').map((r) => ({ ...r, categoryLabel: label(r.category) })),
        /** Llogaria 2330: sa ishte, sa u mbajt, sa u pagua (debitë), sa mbetet në fund të muajit */
        account,
        missingIds: rows.filter((r) => !r.personalNumber && !r.nui).map((r) => ({ invoiceId: r.invoiceId, number: r.number, partnerName: r.partnerName })),
      };
    }
  }

  annual(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = (await this.rows(tx, `${year}-01-01`, `${year}-12-31`)).filter((r) => r.status === 'issued');
      const key = (r: Row) => `${r.partnerId}|${r.category}`;
      const map = new Map<string, { partnerId: string; partnerName: string; nui: string | null; personalNumber: string | null; category: string; label: string; count: number; base: Decimal; amount: Decimal; months: number[] }>();
      for (const r of rows) {
        const k = key(r);
        const e = map.get(k) ?? {
          partnerId: r.partnerId, partnerName: r.partnerName, nui: r.nui, personalNumber: r.personalNumber,
          category: r.category, label: label(r.category), count: 0, base: new Decimal(0), amount: new Decimal(0), months: Array(12).fill(0),
        };
        e.count++;
        e.base = e.base.plus(r.base);
        e.amount = e.amount.plus(r.amount);
        e.months[Number(r.date.slice(5, 7)) - 1] = new Decimal(e.months[Number(r.date.slice(5, 7)) - 1]).plus(r.amount).toNumber();
        map.set(k, e);
      }
      const payees = [...map.values()]
        .sort((a, b) => a.partnerName.localeCompare(b.partnerName, 'sq') || a.label.localeCompare(b.label, 'sq'))
        .map((e) => ({ ...e, base: e.base.toFixed(2), amount: e.amount.toFixed(2), months: e.months.map((m) => new Decimal(m).toFixed(2)) }));
      const months = Array.from({ length: 12 }, (_, i) => rows.filter((r) => Number(r.date.slice(5, 7)) === i + 1).reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2));
      return {
        year, due: withholdingAnnualDue(year), payees, months,
        base: rows.reduce((s, r) => s.plus(r.base), new Decimal(0)).toFixed(2),
        total: rows.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2),
      };
    });
  }

  async periodCsv(ctx: BusinessContext, year: number, month: number) {
    const p = await this.period(ctx, year, month);
    const lines: (string | number | null)[][] = [
      ['Nr.', 'Data', 'Nr. i faturës', 'Marrësi i pagesës', 'Nr. personal', 'NUI', 'Kategoria', 'Baza', 'Norma %', 'Tatimi i mbajtur'],
      ...p.rows.map((r, i) => [i + 1, r.date, r.number, r.partnerName, r.personalNumber, r.nui, r.categoryLabel, n(r.base), n(r.rate), n(r.amount)]),
      ['', '', '', 'Gjithsej', '', '', '', n(p.rows.reduce((s, r) => s.plus(r.base), new Decimal(0)).toFixed(2)), '', n(p.total)],
    ];
    return { name: `tatimi-ne-burim-${year}-${pad(month)}.csv`, body: csv(lines) };
  }

  async annualCsv(ctx: BusinessContext, year: number) {
    const a = await this.annual(ctx, year);
    const lines: (string | number | null)[][] = [
      ['Nr.', 'Marrësi i pagesës', 'Nr. personal', 'NUI', 'Kategoria', 'Pagesa', 'Baza', 'Tatimi i mbajtur', ...['Jan', 'Shk', 'Mar', 'Pri', 'Maj', 'Qer', 'Kor', 'Gus', 'Sht', 'Tet', 'Nën', 'Dhj']],
      ...a.payees.map((p, i) => [i + 1, p.partnerName, p.personalNumber, p.nui, p.label, p.count, n(p.base), n(p.amount), ...p.months.map(n)]),
      ['', 'Gjithsej', '', '', '', '', n(a.base), n(a.total), ...a.months.map(n)],
    ];
    return { name: `tatimi-ne-burim-lista-vjetore-${year}.csv`, body: csv(lines) };
  }

  private async rows(tx: Tx, from: string, to: string) {
    return (await tx.execute<Row>(sql`
      select i.id as "invoiceId", i.number, i.issue_date::text as date, i.status::text as status, p.id as "partnerId", p.name as "partnerName",
             p.nui, p.personal_number as "personalNumber", i.wht_category as category, i.wht_rate::text as rate,
             i.subtotal::text as base, i.wht_amount::text as amount
        from invoices i join partners p on p.id = i.partner_id
       where i.kind = 'purchase' and i.wht_category is not null and i.status <> 'draft'
         and i.issue_date between ${from} and ${to}
       union all
      select i.id, i.number, pay.date::text, i.status::text, p.id, p.name,
             p.nui, p.personal_number, 'farmers', '3.00', pay.amount::text, pay.farmer_tax::text
        from invoice_payments pay join invoices i on i.id = pay.invoice_id
        join partners p on p.id = i.partner_id
       where pay.farmer_tax is not null and pay.date between ${from} and ${to}
       order by 3, 2`)).rows;
  }

  private async account(tx: Tx, from: string, to: string) {
    const [r] = (await tx.execute<{ opening: string; credit: string; debit: string }>(sql`
      select coalesce(sum(l.credit - l.debit) filter (where e.date < ${from}), 0)::numeric(18,2)::text as opening,
             coalesce(sum(l.credit) filter (where e.date between ${from} and ${to}), 0)::numeric(18,2)::text as credit,
             coalesce(sum(l.debit) filter (where e.date between ${from} and ${to}), 0)::numeric(18,2)::text as debit
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where a.code = ${WITHHOLDING_ACCOUNT} and e.status = 'posted' and e.date <= ${to}`)).rows;
    return { code: WITHHOLDING_ACCOUNT, ...r, closing: new Decimal(r.opening).plus(r.credit).minus(r.debit).toFixed(2) };
  }
}
