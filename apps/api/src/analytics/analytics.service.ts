import { BadRequestException, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { resolveAccess, type BusinessContext } from '../businesses/business-access';
import { occurrences } from '../calendar/calendar.service';
import { DbService, type Tx } from '../db/db.service';
import { kosovoDate } from '../fiscal/fiscal.service';

const D = (v: Decimal.Value) => new Decimal(v);
const money = (d: Decimal.Value) => D(d).toFixed(2);
const pad = (n: number) => String(n).padStart(2, '0');
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const addMonths = (d: string, n: number) => {
  const [y, m] = d.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}-01`;
};
/** E njëjta periudhë një vit më parë (29 shkurti → 28). */
const yearBefore = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${pad(m)}-${pad(Math.min(d, last))}`;
};
const pct = (part: Decimal, whole: Decimal) => (whole.isZero() ? null : part.div(whole).times(100).toDecimalPlaces(1).toNumber());
const change = (cur: Decimal, prev: Decimal) => (prev.isZero() ? null : cur.minus(prev).div(prev.abs()).times(100).toDecimalPlaces(1).toNumber());

export const AnalyticsQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });

/** Kontrata e kodeve: 4xxx të hyrat, 5100 kosto e mallrave, 5800 tatimi në fitim (jashtë "shpenzimeve operative"). */
const COGS = '5100';
const INCOME_TAX = '5800';

type Pnl = { revenue: Decimal; cogs: Decimal; opex: Decimal; tax: Decimal };
const pnlResult = (p: Pnl) => p.revenue.minus(p.cogs).minus(p.opex).minus(p.tax);

export type Insight = { tone: 'good' | 'warn' | 'info'; text: string; href?: string };

/**
 * Analitika e biznesit: trendi mujor, marzhet, klientët/furnitorët/artikujt kryesorë, qarkullimi i parave dhe
 * parashikimi i 8 javëve. Lexon vetëm të dhënat e postuara/lëshuara; asgjë nuk ruhet.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly dbs: DbService) {}

  range(q: z.infer<typeof AnalyticsQuery>, today = kosovoDate(new Date())) {
    const to = q.to ?? today;
    const from = q.from ?? addMonths(monthStart(to), -11);
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    if (days(from, to) > 3 * 366) throw new BadRequestException('Periudha mund të jetë deri në 3 vjet');
    return { from, to };
  }

  business(ctx: BusinessContext, q: z.infer<typeof AnalyticsQuery>, today = kosovoDate(new Date())) {
    const { from, to } = this.range(q, today);
    const prev = { from: yearBefore(from), to: yearBefore(to) };
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [cur, before] = [await this.pnl(tx, from, to), await this.pnl(tx, prev.from, prev.to)];
      const monthly = await this.monthly(tx, from, to);
      const position = await this.position(tx, to);
      const previousPosition = await this.position(tx, prev.to);
      const sales = await this.partners(tx, 'sales', from, to, prev);
      const purchases = await this.partners(tx, 'purchase', from, to, prev);
      const {count,top,lowMargin}=await this.items(tx, from, to);
      const items={count,top,lowMargin};
      const expenses = await this.expenses(tx, from, to, prev);
      const forecast = await this.forecast(tx, to > today ? to : today, position.cash);
      const n = days(from, to);
      const dso = cur.revenue.isZero() ? null : D(position.receivables).div(cur.revenue).times(n).round().toNumber();
      const purchasesNet = purchases.rows.reduce((s, r) => s.plus(r.amount), D(0));
      const dpo = purchasesNet.isZero() ? null : D(position.payables).div(purchasesNet).times(n).round().toNumber();
      const gross = cur.revenue.minus(cur.cogs);
      const grossPrev = before.revenue.minus(before.cogs);
      const result = pnlResult(cur);
      const resultPrev = pnlResult(before);
      const kpi = (c: Decimal, p: Decimal) => ({ value: money(c), previous: money(p), change: change(c, p) });
      const kpis = {
        revenue: kpi(cur.revenue, before.revenue),
        grossProfit: { ...kpi(gross, grossPrev), margin: pct(gross, cur.revenue), previousMargin: pct(grossPrev, before.revenue) },
        expenses: kpi(cur.opex, before.opex),
        result: { ...kpi(result, resultPrev), margin: pct(result, cur.revenue), previousMargin: pct(resultPrev, before.revenue) },
        cash: kpi(D(position.cash), D(previousPosition.cash)),
        receivables: { value: position.receivables, overdue: position.receivablesOverdue, dso },
        payables: { value: position.payables, overdue: position.payablesOverdue, dpo },
      };
      return {
        period: { from, to }, previous: prev, kpis, monthly, expenses, customers: sales, suppliers: purchases, items, forecast,
        insights: this.insights({ cur, before, monthly, sales, items, forecast, position, dso }),
      };
    });
  }

  /** Fitimi/humbja nga libri kryesor, pa regjistrimet e mbylljes së vitit. */
  async pnl(tx: Tx, from: string, to: string): Promise<Pnl> {
    const [r] = (await tx.execute<{ revenue: string; cogs: string; opex: string; tax: string }>(sql`
      select coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit end), 0)::text as revenue,
             coalesce(sum(case when a.code = ${COGS} then l.debit - l.credit end), 0)::text as cogs,
             coalesce(sum(case when a.type = 'expense' and a.code not in (${COGS}, ${INCOME_TAX}) then l.debit - l.credit end), 0)::text as opex,
             coalesce(sum(case when a.code = ${INCOME_TAX} then l.debit - l.credit end), 0)::text as tax
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and e.date between ${from}::date and ${to}::date and a.type in ('revenue', 'expense')
         and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'`)).rows;
    return { revenue: D(r.revenue), cogs: D(r.cogs), opex: D(r.opex), tax: D(r.tax) };
  }

  private async monthly(tx: Tx, from: string, to: string) {
    const rows = (await tx.execute<{ ym: string; revenue: string; cogs: string; opex: string; tax: string }>(sql`
      select to_char(e.date, 'YYYY-MM') as ym,
             coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit end), 0)::text as revenue,
             coalesce(sum(case when a.code = ${COGS} then l.debit - l.credit end), 0)::text as cogs,
             coalesce(sum(case when a.type = 'expense' and a.code not in (${COGS}, ${INCOME_TAX}) then l.debit - l.credit end), 0)::text as opex,
             coalesce(sum(case when a.code = ${INCOME_TAX} then l.debit - l.credit end), 0)::text as tax
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and e.date between ${from}::date and ${to}::date and a.type in ('revenue', 'expense')
         and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'
       group by 1`)).rows;
    const cash = (await tx.execute<{ ym: string; delta: string }>(sql`
      select to_char(e.date, 'YYYY-MM') as ym, sum(l.debit - l.credit)::text as delta
        from journal_lines l join journal_entries e on e.id = l.entry_id
       where e.status = 'posted' and e.date <= ${to}::date
         and l.account_id in (select ledger_account_id from bank_accounts union select ledger_account_id from cash_registers)
       group by 1 order by 1`)).rows;
    const byMonth = new Map(rows.map((r) => [r.ym, r]));
    const out: { month: string; revenue: string; cogs: string; expenses: string; result: string; cash: string }[] = [];
    let running = D(0);
    let ci = 0;
    for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) {
      const ym = m.slice(0, 7);
      while (ci < cash.length && cash[ci].ym <= ym) running = running.plus(cash[ci++].delta);
      const r = byMonth.get(ym);
      const p: Pnl = { revenue: D(r?.revenue ?? 0), cogs: D(r?.cogs ?? 0), opex: D(r?.opex ?? 0), tax: D(r?.tax ?? 0) };
      out.push({ month: ym, revenue: money(p.revenue), cogs: money(p.cogs), expenses: money(p.opex), result: money(pnlResult(p)), cash: money(running) });
    }
    return out;
  }

  /** Paraja, borxhet dhe detyrimet në një datë (faturat e lëshuara minus pagesat deri atëherë). */
  async position(tx: Tx, date: string) {
    const [r] = (await tx.execute<Record<string, string>>(sql`
      with open as (
        select i.kind, coalesce(i.due_date, i.issue_date) as due,
               i.total - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id and p.date <= ${date}::date), 0) as rest
          from invoices i
         where i.issue_date <= ${date}::date and (i.status = 'issued' or (i.status = 'cancelled' and i.cancelled_at::date > ${date}::date)))
      select coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
                        where e.status = 'posted' and e.date <= ${date}::date
                          and l.account_id in (select ledger_account_id from bank_accounts union select ledger_account_id from cash_registers)), 0)::numeric(18,2)::text as cash,
             coalesce((select sum(rest) from open where kind = 'sales' and rest > 0), 0)::numeric(18,2)::text as receivables,
             coalesce((select sum(rest) from open where kind = 'sales' and rest > 0 and due < ${date}::date), 0)::numeric(18,2)::text as "receivablesOverdue",
             coalesce((select sum(rest) from open where kind = 'purchase' and rest > 0), 0)::numeric(18,2)::text as payables,
             coalesce((select sum(rest) from open where kind = 'purchase' and rest > 0 and due < ${date}::date), 0)::numeric(18,2)::text as "payablesOverdue"`)).rows;
    return r as { cash: string; receivables: string; receivablesOverdue: string; payables: string; payablesOverdue: string };
  }

  /** Klientët ose furnitorët sipas vlerës neto (faturat minus notat e kreditit); shitjet me kupon si një rresht. */
  private async partners(tx: Tx, kind: 'sales' | 'purchase', from: string, to: string, prev: { from: string; to: string }) {
    const q = (f: string, t: string) => sql`
      select p.id, p.name, sum(x.net)::numeric(18,2) as amount from (
        select i.partner_id, i.subtotal as net from invoices i
         where i.kind = ${kind} and i.status = 'issued' and not i.opening and i.issue_date between ${f}::date and ${t}::date
        union all
        select n.partner_id, -n.subtotal from credit_notes n
         where n.kind = ${kind} and n.status = 'issued' and n.issue_date between ${f}::date and ${t}::date) x
      join partners p on p.id = x.partner_id group by p.id, p.name`;
    const cur = (await tx.execute<{ id: string; name: string; amount: string }>(q(from, to))).rows;
    const before = new Map((await tx.execute<{ id: string; amount: string }>(q(prev.from, prev.to))).rows.map((r) => [r.id, r.amount]));
    // Ditët mesatare deri në pagesë (të ponderuara me shumën), për faturat e paguara plotësisht në periudhë
    const pay = new Map((await tx.execute<{ id: string; days: string }>(sql`
      select i.partner_id as id, (sum((p.date - i.issue_date) * p.amount) / nullif(sum(p.amount), 0))::numeric(8,0)::text as days
        from invoices i join invoice_payments p on p.invoice_id = i.id
       where i.kind = ${kind} and i.status = 'issued' and i.issue_date between ${from}::date and ${to}::date and not p.withholding
       group by i.partner_id`)).rows.map((r) => [r.id, Number(r.days)]));
    const open = new Map((await tx.execute<{ id: string; rest: string }>(sql`
      select i.partner_id as id, sum(i.total - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0))::numeric(18,2)::text as rest
        from invoices i where i.kind = ${kind} and i.status = 'issued' group by i.partner_id`)).rows.map((r) => [r.id, r.rest]));
    const rows: { id: string | null; name: string; amount: string; previous: string; change: number | null; share: number | null; open: string; daysToPay: number | null }[] =
      cur.map((r) => ({ id: r.id, name: r.name, amount: money(r.amount), previous: money(before.get(r.id) ?? 0), change: change(D(r.amount), D(before.get(r.id) ?? 0)),
        share: null, open: money(Decimal.max(0, D(open.get(r.id) ?? 0))), daysToPay: pay.get(r.id) ?? null }));
    if (kind === 'sales') {
      const pos = (f: string, t: string) => sql`
        select coalesce(sum(case when c.type = 'sale' then c.total_no_tax else -c.total_no_tax end), 0)::numeric(18,2)::text as amount
          from fiscal_coupons c left join fiscal_settings s on s.business_id=c.business_id where c.environment=coalesce(s.environment,'simulation') and c.date between ${f}::date and ${t}::date`;
      const [a] = (await tx.execute<{ amount: string }>(pos(from, to))).rows;
      const [b] = (await tx.execute<{ amount: string }>(pos(prev.from, prev.to))).rows;
      if (!D(a.amount).isZero() || !D(b.amount).isZero())
        rows.push({ id: null, name: 'Shitjet me kupon fiskal (arka)', amount: money(a.amount), previous: money(b.amount), change: change(D(a.amount), D(b.amount)), share: null, open: '0.00', daysToPay: 0 });
    }
    const total = rows.reduce((s, r) => s.plus(r.amount), D(0));
    for (const r of rows) r.share = pct(D(r.amount), total);
    rows.sort((x, y) => D(y.amount).comparedTo(x.amount));
    return { total: money(total), count: rows.length, rows: rows.slice(0, 10) };
  }

  /** Marzhi sipas artikullit: të hyrat neto (fatura, kupon, minus kthimet) dhe kosto nga daljet e magazinës. */
  async items(tx: Tx, from: string, to: string) {
    const rows = (await tx.execute<{ id: string; code: string; name: string; unit: string; qty: string; revenue: string; cost: string }>(sql`
      with rev as (
        select l.item_id, l.quantity as qty, l.net as revenue from invoice_lines l join invoices i on i.id = l.invoice_id
         where i.kind = 'sales' and i.status = 'issued' and l.item_id is not null and i.issue_date between ${from}::date and ${to}::date
        union all
        select l.item_id, -l.quantity, -l.net from credit_note_lines l join credit_notes n on n.id = l.credit_note_id
         where n.kind = 'sales' and n.status = 'issued' and l.item_id is not null and n.issue_date between ${from}::date and ${to}::date
        union all
        select ci.item_id, case when c.type = 'sale' then ci.quantity else -ci.quantity end,
               (case when c.type = 'sale' then 1 else -1 end) * round(ci.total / (1 + case ci.tax when '18' then 0.18 when '8' then 0.08 else 0 end), 2)
          from fiscal_coupon_items ci join fiscal_coupons c on c.id = ci.coupon_id left join fiscal_settings s on s.business_id=c.business_id
         where c.environment=coalesce(s.environment,'simulation') and ci.item_id is not null and c.date between ${from}::date and ${to}::date),
      cost as (
        select coalesce(m.sold_item_id, m.item_id) as item_id, -sum(m.value) as cost from stock_movements m join stock_documents d on d.id = m.document_id
         where d.kind in ('sale', 'pos', 'sale_return', 'pos_return') and m.date between ${from}::date and ${to}::date group by 1)
      select it.id, it.code, it.name, it.unit, sum(r.qty)::numeric(18,3)::text as qty, sum(r.revenue)::numeric(18,2)::text as revenue,
             coalesce(max(c.cost), 0)::numeric(18,2)::text as cost
        from rev r join items it on it.id = r.item_id left join cost c on c.item_id = r.item_id
       group by it.id order by sum(r.revenue) desc`)).rows;
    const all = rows.map((r) => {
      const margin = D(r.revenue).minus(r.cost);
      return { ...r, margin: money(margin), marginPct: pct(margin, D(r.revenue)) };
    });
    const lowMargin = all.filter((r) => D(r.revenue).gt(0) && r.marginPct !== null && r.marginPct < 10).slice(0, 5);
    return { count: all.length, top: all.slice(0, 15), lowMargin, all };
  }

  private async expenses(tx: Tx, from: string, to: string, prev: { from: string; to: string }) {
    const q = (f: string, t: string) => sql`
      select a.id, a.code, a.name, sum(l.debit - l.credit)::numeric(18,2)::text as amount
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and e.date between ${f}::date and ${t}::date and a.type = 'expense'
         and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'
       group by a.id`;
    const cur = (await tx.execute<{ id: string; code: string; name: string; amount: string }>(q(from, to))).rows.filter((r) => !D(r.amount).isZero());
    const before = new Map((await tx.execute<{ id: string; amount: string }>(q(prev.from, prev.to))).rows.map((r) => [r.id, r.amount]));
    const total = cur.reduce((s, r) => s.plus(r.amount), D(0));
    return {
      total: money(total),
      rows: cur.sort((a, b) => D(b.amount).comparedTo(a.amount))
        .map((r) => ({ code: r.code, name: r.name, amount: r.amount, previous: money(before.get(r.id) ?? 0), change: change(D(r.amount), D(before.get(r.id) ?? 0)), share: pct(D(r.amount), total) })),
    };
  }

  /**
   * Parashikimi i parasë për 8 javë: hyrjet nga borxhet e klientëve sipas afatit (të vonuarat në javën e parë),
   * daljet për furnitorët, pagat (mesatarja e 3 muajve të fundit, më 15), TVSH-ja e pagueshme (më 20) dhe afatet e veta me shumë.
   */
  async forecast(tx: Tx, today: string, cash: string, extended=false) {
    const weeks = Array.from({ length: extended?13:8 }, (_, i) => ({ start: addDays(today, i * 7), end: addDays(today, i * 7 + 6), inflow: D(0), outflow: D(0), items: [] as { label: string; amount: string; kind: 'in' | 'out' }[] }));
    const end = extended?addDays(today,89):weeks[7].end;
    const horizons=[30,60,90].map(days=>({days,end:addDays(today,days-1),inflow:D(0),outflow:D(0)}));
    const put = (date: string, amount: Decimal, label: string, kind: 'in' | 'out') => {
      if (amount.lte(0) || date > end) return;
      for(const horizon of horizons) if(date<=horizon.end){
        if(kind==='in') horizon.inflow=horizon.inflow.plus(amount);
        else horizon.outflow=horizon.outflow.plus(amount);
      }
      const w = weeks.find((x) => date <= x.end) ?? weeks[0];
      if (kind === 'in') w.inflow = w.inflow.plus(amount);
      else w.outflow = w.outflow.plus(amount);
      w.items.push({ label, amount: money(amount), kind });
    };
    const open = (await tx.execute<{ kind: 'sales' | 'purchase'; due: string; partner: string; number: string | null; rest: string }>(sql`
      select * from (
        select i.kind, coalesce(i.due_date, i.issue_date)::text as due, p.name as partner, i.number,
               (i.total - coalesce((select sum(x.amount) from invoice_payments x where x.invoice_id = i.id), 0))::numeric(18,2)::text as rest
          from invoices i join partners p on p.id = i.partner_id where i.status = 'issued') t
       where rest::numeric > 0 order by due`)).rows;
    // Borxhet e klientëve më shumë se 60 ditë pas afatit nuk llogariten si arkëtim (të pasigurta); detyrimet tona po
    let doubtful = D(0);
    const stale = addDays(today, -60);
    for (const o of open) {
      if (o.kind === 'sales' && o.due < stale) {
        doubtful = doubtful.plus(o.rest);
        continue;
      }
      put(o.due < today ? today : o.due, D(o.rest), `${o.kind === 'sales' ? 'Arkëtim' : 'Pagesë'} · ${o.partner}${o.number ? ` (${o.number})` : ''}`, o.kind === 'sales' ? 'in' : 'out');
    }
    // Pagat: mesatarja e 3 listëpagesave të fundit (neto + tatimi + kontributet), paguhen më 15
    const [pr] = (await tx.execute<{ avg: string | null }>(sql`
      select avg(net + tax + pension_employee + pension_employer)::numeric(18,2)::text as avg
        from (select * from payroll_runs where status = 'posted' order by year desc, month desc limit 3) r`)).rows;
    // TVSH: saldo e pagueshme (2200 − 1400) paguhet më 20
    const [vat] = (await tx.execute<{ due: string }>(sql`
      select coalesce(sum(case when a.code = '2200' then l.credit - l.debit when a.code = '1400' then l.credit - l.debit end), 0)::numeric(18,2)::text as due
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and e.date <= ${today}::date and a.code in ('2200', '1400')`)).rows;
    for (let m = monthStart(today); m <= end; m = addMonths(m, 1)) {
      const ym = m.slice(0, 7);
      if (pr?.avg) {
        const d = `${ym}-15`;
        if (d >= today) put(d, D(pr.avg), 'Pagat dhe kontributet (mesatarja)', 'out');
      }
      const v = `${ym}-20`;
      if (v >= today && D(vat.due).gt(0)) {
        put(v, D(vat.due), 'TVSH e pagueshme', 'out');
        vat.due = '0';
      }
    }
    // Afatet e veta me shumë (qiraja, sigurimet...)
    const events = (await tx.execute<{ id: string; title: string; date: string; repeat: 'none' | 'monthly' | 'quarterly' | 'yearly'; until: string | null; amount: string }>(sql`
      select id, title, date::text, repeat::text as repeat, until::text, amount::text from calendar_events where amount > 0`)).rows;
    const done = new Set((await tx.execute<{ k: string }>(sql`select event_id || ':' || occurrence::text as k from calendar_event_done`)).rows.map((r) => r.k));
    for (const e of events) for (const d of occurrences(e, today, end)) if (!done.has(`${e.id}:${d}`)) put(d, D(e.amount), e.title, 'out');

    let balance = D(cash);
    const out = weeks.map((w) => {
      balance = balance.plus(w.inflow).minus(w.outflow);
      return { start: w.start, end: w.end, inflow: money(w.inflow), outflow: money(w.outflow), balance: money(balance), items: w.items.sort((a, b) => D(b.amount).comparedTo(a.amount)).slice(0, 6) };
    });
    const low = out.reduce((m, w) => (D(w.balance).lt(m.balance) ? w : m), out[0]);
    return { start: money(cash), horizons:horizons.filter(()=>extended).map(h=>({
      days:h.days,end:h.end,inflow:money(h.inflow),outflow:money(h.outflow),balance:money(D(cash).plus(h.inflow).minus(h.outflow))
    })), weeks: out, lowest: { week: low.start, balance: low.balance }, doubtful: money(doubtful) };
  }

  private insights(a: {
    cur: Pnl; before: Pnl; monthly: { month: string; revenue: string; result: string }[];
    sales: { rows: { name: string; share: number | null; id: string | null }[] }; items: { lowMargin: { name: string; marginPct: number | null }[] };
    forecast: { lowest: { week: string; balance: string } }; position: { receivables: string; receivablesOverdue: string }; dso: number | null;
  }): Insight[] {
    const out: Insight[] = [];
    const ch = change(a.cur.revenue, a.before.revenue);
    if (ch !== null && ch <= -15) out.push({ tone: 'warn', text: `Të hyrat janë ${Math.abs(ch)}% më të ulëta se e njëjta periudhë një vit më parë.`, href: 'reports/income' });
    else if (ch !== null && ch >= 15) out.push({ tone: 'good', text: `Të hyrat janë rritur ${ch}% krahasuar me një vit më parë.` });
    const gm = pct(a.cur.revenue.minus(a.cur.cogs), a.cur.revenue);
    const gmPrev = pct(a.before.revenue.minus(a.before.cogs), a.before.revenue);
    if (gm !== null && gmPrev !== null && gm < gmPrev - 3) out.push({ tone: 'warn', text: `Marzhi bruto ra nga ${gmPrev}% në ${gm}%: kontrolloni çmimet e blerjes dhe të shitjes.` });
    const top = a.sales.rows.find((r) => r.id);
    if (top?.share && top.share >= 40) out.push({ tone: 'warn', text: `${top.name} sjell ${top.share}% të shitjeve: varësi e lartë nga një klient.`, href: 'partners' });
    if (D(a.position.receivables).gt(0)) {
      const share = pct(D(a.position.receivablesOverdue), D(a.position.receivables));
      if (share !== null && share >= 30) out.push({ tone: 'warn', text: `${share}% e borxheve të klientëve kanë kaluar afatin.`, href: 'reports/aging' });
    }
    if (a.dso !== null && a.dso > 60) out.push({ tone: 'info', text: `Klientët paguajnë mesatarisht pas ${a.dso} ditësh.` });
    if (D(a.forecast.lowest.balance).lt(0)) out.push({ tone: 'warn', text: `Sipas parashikimit, paraja bie në ${money(a.forecast.lowest.balance)} € në javën e ${a.forecast.lowest.week}.` });
    for (const i of a.items.lowMargin.slice(0, 2)) out.push({ tone: 'info', text: `${i.name}: marzh ${i.marginPct}% (nën 10%).`, href: 'inventory' });
    const losses = a.monthly.filter((m) => D(m.revenue).gt(0) && D(m.result).lt(0)).length;
    if (losses >= 3) out.push({ tone: 'warn', text: `${losses} muaj me humbje në periudhë.` });
    return out;
  }

  /** Krahasimi i bizneseve të zyrës (vetëm ato ku përdoruesi lexon raportet): vitin deri sot ndaj vitit të kaluar. */
  async office(userId: string, today = kosovoDate(new Date())) {
    const from = `${today.slice(0, 4)}-01-01`;
    const prev = { from: yearBefore(from), to: yearBefore(today) };
    const list = await this.dbs.asUser(userId, async (tx) => {
      const rows = (await tx.execute<{ id: string; name: string }>(sql`select id, name from businesses order by name`)).rows;
      const ok = [];
      for (const b of rows) if ((await resolveAccess(tx, userId, b.id))?.permissions.includes('reports.read')) ok.push(b);
      return ok;
    });
    const out: { id: string; name: string; revenue: string; revenueChange: number | null; result: string; margin: number | null; cash: string; receivables: string; receivablesOverdue: string }[] = [];
    for (const b of list) {
      const row = await this.dbs.inBusiness(userId, b.id, async (tx) => {
        const [cur, before] = [await this.pnl(tx, from, today), await this.pnl(tx, prev.from, prev.to)];
        const pos = await this.position(tx, today);
        return {
          id: b.id, name: b.name, revenue: money(cur.revenue), revenueChange: change(cur.revenue, before.revenue),
          result: money(pnlResult(cur)), margin: pct(pnlResult(cur), cur.revenue), cash: pos.cash,
          receivables: pos.receivables, receivablesOverdue: pos.receivablesOverdue,
        };
      });
      out.push(row);
    }
    const sum = (k: 'revenue' | 'result' | 'cash' | 'receivables' | 'receivablesOverdue') => money(out.reduce((s, r) => s.plus(r[k]), D(0)));
    return { period: { from, to: today }, businesses: out, totals: { revenue: sum('revenue'), result: sum('result'), cash: sum('cash'), receivables: sum('receivables'), receivablesOverdue: sum('receivablesOverdue') } };
  }

}
