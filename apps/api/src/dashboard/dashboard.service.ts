import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { resolveAccess, type BusinessContext } from '../businesses/business-access';
import type { Permission } from '../common/permissions';
import { DeclarationsService } from '../declarations/declarations.service';
import { DbService, type Tx } from '../db/db.service';
import { businesses } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { AnnualReturnService } from '../annual-return/annual-return.service';
import { PrepaymentsService } from '../prepayments/prepayments.service';
import { periodBounds, VatService } from '../vat/vat.service';
import { WithholdingService } from '../withholding/withholding.service';

const money = (v: Decimal.Value) => new Decimal(v).toFixed(2);
const pad = (n: number) => String(n).padStart(2, '0');
const ym = (y: number, m: number) => `${y}-${pad(m)}`;
const prevMonth = (y: number, m: number) => (m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 });
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const monthName = (y: number, m: number) => `${MONTHS[m - 1]} ${y}`;

export type Deadline = { key: string; label: string; due: string; daysLeft: number; done: boolean; amount?: string; note?: string; href: string };
export type Task = { key: string; label: string; count: number; href: string; tone: 'warn' | 'info' };

/** Kushti i përbashkët: regjistrimet e postuara, pa mbylljen e vitit (dhe stornon e saj). */
const NOT_CLOSING = sql`coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'`;

@Injectable()
export class DashboardService {
  constructor(
    private readonly dbs: DbService,
    private readonly vat: VatService,
    private readonly withholding: WithholdingService,
    private readonly prepayments: PrepaymentsService,
    private readonly annualReturn: AnnualReturnService,
  ) {}

  /** Paneli i biznesit: shifrat kryesore, afatet dhe detyrat; çdo pjesë vetëm me lejen përkatëse. */
  async business(ctx: BusinessContext, date = kosovoDate(new Date())) {
    const can = (p: Permission) => ctx.permissions.includes(p);
    const [y, m] = date.split('-').map(Number);
    const prev = prevMonth(y, m);
    const data = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [biz] = await tx.select({ name: businesses.name, vatRegistered: businesses.vatRegistered }).from(businesses).where(sql`${businesses.id} = ${ctx.businessId}`);
      return {
        biz,
        finance: can('reports.read') ? await this.finance(tx, date) : null,
        liquidity: can('reports.read') || can('bank.read') || can('cash.read')
          ? await this.liquidity(tx, date, { bank: can('reports.read') || can('bank.read'), cash: can('reports.read') || can('cash.read') })
          : null,
        receivables: can('invoices.read') ? await this.openInvoices(tx, 'sales', date) : null,
        payables: can('invoices.read') ? await this.openInvoices(tx, 'purchase', date) : null,
        fiscalToday: can('fiscal.read') ? await this.fiscalToday(tx, date) : null,
        tasks: await this.tasks(tx, ctx, date),
        payroll: can('payroll.read') ? await this.payrollStatus(tx, prev.year, prev.month) : null,
        vatFiled: !!(await DeclarationsService.filedTx(tx, 'vat', prev.year, prev.month)),
      };
    });

    // Afatet e muajit të kaluar
    const deadlines: Deadline[] = [];
    // Afati quhet i kryer vetëm kur deklarata është shënuar si e dorëzuar (jo kur kalon data).
    const filedNote = (d: { filedOn: string; reference: string | null }) => `Dorëzuar më ${d.filedOn}${d.reference ? ` · nr. ${d.reference}` : ''}`;
    if (can('reports.read') && (data.biz.vatRegistered || data.vatFiled)) {
      const { due } = periodBounds(prev.year, prev.month);
      const v = await this.vat.period(ctx, prev.year, prev.month);
      if (v.business.vatActive || v.declaration) {
        const net = new Decimal(v.summary.netVat);
        const d = v.declaration;
        deadlines.push({
          key: 'vat', label: `Deklarata e TVSH-së · ${monthName(prev.year, prev.month)}`, due, daysLeft: daysBetween(date, due), done: !!d,
          amount: d ? (new Decimal(d.amount).gt(0) ? money(d.amount) : undefined) : net.gt(0) ? money(net) : undefined,
          note: d ? (d.changedSinceFiling ? `${filedNote(d)} · librat kanë ndryshuar pas dorëzimit` : filedNote(d))
            : net.lt(0) ? `Tepricë ${money(net.neg())} € që bartet · nuk është shënuar si e dorëzuar` : net.isZero() ? 'Pa TVSH për pagesë · nuk është shënuar si e dorëzuar' : 'Nuk është shënuar si e dorëzuar',
          href: `vat?year=${prev.year}&month=${prev.month}`,
        });
      }
    }
    if (can('reports.read')) {
      const w = await this.withholding.period(ctx, prev.year, prev.month);
      if (new Decimal(w.total).gt(0) || w.declaration) {
        const d = w.declaration;
        deadlines.push({
          key: 'withholding', label: `Tatimi në burim (WR) · ${monthName(prev.year, prev.month)}`, due: w.due, daysLeft: daysBetween(date, w.due),
          done: !!d, amount: money(new Decimal(d?.amount ?? w.total)),
          note: d ? (d.changedSinceFiling ? `${filedNote(d)} · tatimi i mbajtur ka ndryshuar pas dorëzimit` : filedNote(d)) : `${w.rows.length} pagesa me tatim të mbajtur · nuk është shënuar si e dorëzuar`,
          href: `withholding?year=${prev.year}&month=${prev.month}`,
        });
      }
    }
    if (can('reports.read') && (m - 1) % 3 === 0) {
      // Kësti i tremujorit të kaluar: shfaqet në muajin e afatit (15 janar, prill, korrik, tetor)
      const cq = Math.floor((m - 1) / 3) + 1;
      const pq = cq === 1 ? { year: y - 1, quarter: 4 } : { year: y, quarter: cq - 1 };
      const o = await this.prepayments.year(ctx, pq.year, date);
      const q = o.quarters[pq.quarter - 1];
      if (o.regime.basis !== 'none') {
        deadlines.push({
          key: 'prepayment', label: `Kësti i tatimit në të ardhura · ${q.label}`, due: q.due, daysLeft: daysBetween(date, q.due),
          done: !!q.declared, amount: q.declared?.amount ?? q.suggestion?.amount,
          note: q.declared ? 'Kësti është deklaruar' : 'Kësti nuk është deklaruar', href: `prepayments?year=${pq.year}`,
        });
      }
    }
    if (can('reports.read') && m <= 3) {
      // Deklarata vjetore e vitit të kaluar: afati 31 mars
      const r = await this.annualReturn.get(ctx, y - 1, date);
      if (r.computed.basis !== 'none') {
        const payable = new Decimal(r.computed.payable);
        deadlines.push({
          key: 'annual-return', label: `Deklarata vjetore e tatimit në të ardhura · ${y - 1}`, due: r.due, daysLeft: daysBetween(date, r.due),
          done: r.status === 'filed', amount: payable.gt(0) ? money(payable) : undefined,
          note: r.status === 'filed' ? 'Deklarata është dorëzuar' : payable.lt(0) ? `Tepricë ${money(payable.neg())} €` : 'Deklarata nuk është dorëzuar',
          href: `annual-return?year=${y - 1}`,
        });
      }
    }
    if (data.payroll?.required) {
      const due = `${y}-${pad(m)}-15`;
      deadlines.push({
        key: 'payroll', label: `Pagat dhe kontributet · ${monthName(prev.year, prev.month)}`, due, daysLeft: daysBetween(date, due), done: !!data.payroll.filed,
        amount: data.payroll.filed?.amount ?? data.payroll.amount ?? undefined,
        note: data.payroll.filed ? filedNote(data.payroll.filed)
          : data.payroll.posted ? 'Listëpagesa është postuar · deklarata nuk është shënuar si e dorëzuar' : 'Listëpagesa nuk është llogaritur', href: 'payroll',
      });
    }
    deadlines.sort((a, b) => a.due.localeCompare(b.due));

    return {
      date, business: data.biz, deadlines, tasks: data.tasks,
      finance: data.finance, liquidity: data.liquidity, receivables: data.receivables, payables: data.payables, fiscalToday: data.fiscalToday,
    };
  }

  /** Paneli i zyrës: për çdo biznes të përdoruesit, detyrat, borxhet e vonuara dhe afati më i afërt. */
  async office(userId: string, date = kosovoDate(new Date())) {
    const list = await this.dbs.asUser(userId, async (tx) => {
      const rows = await tx.select({ id: businesses.id, name: businesses.name, nui: businesses.nui }).from(businesses).orderBy(businesses.name);
      const out = [];
      for (const b of rows) {
        const access = await resolveAccess(tx, userId, b.id);
        if (access && access.role!=='branch_manager' && access.role!=='sales_agent') out.push({ ...b, access });
      }
      return out;
    });
    const result = [];
    for (const b of list) {
      const ctx: BusinessContext = { userId, businessId: b.id, ...b.access };
      const d = await this.business(ctx, date);
      const open = d.deadlines.filter((x) => !x.done);
      result.push({
        id: b.id, name: b.name, nui: b.nui, role: b.access.role,
        tasks: d.tasks, overdueReceivables: d.receivables?.overdue ?? null, overdueCount: d.receivables?.overdueCount ?? 0,
        nextDeadline: open[0] ?? null, cash: d.liquidity?.total ?? null, result: d.finance?.year.result ?? null,
      });
    }
    return { date, businesses: result };
  }

  // ---------- Pjesët ----------

  private async finance(tx: Tx, date: string) {
    const [y, m] = date.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
    const rows = (await tx.execute<{ month: string; revenue: string; expenses: string }>(sql`
      select to_char(e.date, 'YYYY-MM') as month,
             coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit end), 0)::numeric(18,2)::text as revenue,
             coalesce(sum(case when a.type = 'expense' then l.debit - l.credit end), 0)::numeric(18,2)::text as expenses
        from journal_lines l
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        join accounts a on a.id = l.account_id
       where a.type in ('revenue', 'expense') and e.date between ${start}::date and ${date}::date and ${NOT_CLOSING}
       group by 1`)).rows;
    const by = new Map(rows.map((r) => [r.month, r]));
    const trend = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(y, m - 12 + i, 1));
      const k = ym(d.getUTCFullYear(), d.getUTCMonth() + 1);
      const r = by.get(k);
      return { month: k, revenue: r?.revenue ?? '0.00', expenses: r?.expenses ?? '0.00' };
    });
    const sum = (ks: string[]) => {
      const rev = ks.reduce((s, k) => s.plus(by.get(k)?.revenue ?? 0), new Decimal(0));
      const exp = ks.reduce((s, k) => s.plus(by.get(k)?.expenses ?? 0), new Decimal(0));
      return { revenue: money(rev), expenses: money(exp), result: money(rev.minus(exp)) };
    };
    const p = prevMonth(y, m);
    return {
      month: { ...sum([ym(y, m)]), label: monthName(y, m) },
      previousMonth: { ...sum([ym(p.year, p.month)]), label: monthName(p.year, p.month) },
      year: { ...sum(Array.from({ length: m }, (_, i) => ym(y, i + 1))), label: String(y) },
      trend,
    };
  }

  /** Saldot e bankës dhe arkës; secila vetëm me lejen e vet (arkëtari nuk sheh bankën). */
  private async liquidity(tx: Tx, date: string, show: { bank: boolean; cash: boolean }) {
    const rows = (await tx.execute<{ kind: 'bank' | 'cash'; id: string; name: string; code: string; balance: string }>(sql`
      select x.kind, x.id, x.name, a.code,
             coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
                        where l.account_id = a.id and e.status = 'posted' and e.date <= ${date}::date), 0)::numeric(18,2)::text as balance
        from (select 'bank' as kind, id, name, ledger_account_id from bank_accounts
              union all select 'cash', id, name, ledger_account_id from cash_registers) x
        join accounts a on a.id = x.ledger_account_id
       order by x.kind, a.code`)).rows.filter((r) => show[r.kind]);
    return { accounts: rows, total: money(rows.reduce((s, r) => s.plus(r.balance), new Decimal(0))) };
  }

  private async openInvoices(tx: Tx, kind: 'sales' | 'purchase', date: string) {
    const rows = (await tx.execute<{ id: string; number: string | null; partnerName: string; dueDate: string | null; issueDate: string; remaining: string; days: number }>(sql`
      select * from (
        select i.id, i.number, p.name as "partnerName", i.due_date::text as "dueDate", i.issue_date::text as "issueDate",
               (i.total - coalesce((select sum(x.amount) from invoice_payments x where x.invoice_id = i.id), 0))::numeric(18,2)::text as remaining,
               (${date}::date - coalesce(i.due_date, i.issue_date))::int as days
          from invoices i join partners p on p.id = i.partner_id
         where i.kind = ${kind} and i.status = 'issued') t
       where remaining::numeric > 0
       order by days desc`)).rows;
    const overdue = rows.filter((r) => r.days > 0);
    const dueSoon = rows.filter((r) => r.days <= 0 && r.days >= -7);
    return {
      open: money(rows.reduce((s, r) => s.plus(r.remaining), new Decimal(0))), openCount: rows.length,
      overdue: money(overdue.reduce((s, r) => s.plus(r.remaining), new Decimal(0))), overdueCount: overdue.length,
      dueSoon: money(dueSoon.reduce((s, r) => s.plus(r.remaining), new Decimal(0))), dueSoonCount: dueSoon.length,
      top: overdue.slice(0, 5).map((r) => ({ ...r, daysOverdue: r.days })),
      upcoming: dueSoon.slice(0, 5).map(({ days, ...invoice }) => ({ ...invoice, daysLeft: -days })),
    };
  }

  /** Vetëm kur biznesi ka pajisje fiskale aktive në mjedisin aktual. */
  private async fiscalToday(tx: Tx, date: string) {
    const [dev] = (await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from fiscal_devices d join fiscal_settings s on s.environment = d.environment where d.active`)).rows;
    if (!dev?.n) return null;
    const [r] = (await tx.execute<{ count: number; total: string }>(sql`
      select count(*) filter (where c.type = 'sale')::int as count,
             coalesce(sum(case when c.type = 'sale' then c.total else -c.total end), 0)::numeric(18,2)::text as total
        from fiscal_coupons c join fiscal_settings s on s.environment = c.environment
       where c.date = ${date}::date`)).rows;
    return r ?? { count: 0, total: '0.00' };
  }

  private async payrollStatus(tx: Tx, year: number, month: number) {
    const { from, to } = periodBounds(year, month);
    const [r] = (await tx.execute<{ employed: number; runId: string | null; amount: string | null }>(sql`
      select (select count(*) from employees where start_date <= ${to}::date and (end_date is null or end_date >= ${from}::date))::int as employed,
             r.id as "runId", (r.tax + r.pension_employee + r.pension_employer)::numeric(18,2)::text as amount
        from (select 1) one left join payroll_runs r on r.year = ${year} and r.month = ${month} and r.status = 'posted'`)).rows;
    const filed = await DeclarationsService.filedTx(tx, 'payroll', year, month);
    return { required: r.employed > 0 || !!filed, posted: !!r.runId, amount: r.amount, filed };
  }

  private async tasks(tx: Tx, ctx: BusinessContext, date: string) {
    const can = (p: Permission) => ctx.permissions.includes(p);
    const [y, m] = date.split('-').map(Number);
    const prev = prevMonth(y, m);
    const [c] = (await tx.execute<Record<string, number>>(sql`
      select (select count(*) from invoices where status = 'draft' and kind = 'sales')::int as "salesDrafts",
             (select count(*) from invoices where status = 'draft' and kind = 'purchase')::int as "purchaseDrafts",
             (select count(*) from journal_entries where status = 'draft')::int as "journalDrafts",
             (select count(*) from bank_transactions where status = 'unmatched')::int as "unmatched",
             (select count(*) from fiscal_coupons c join fiscal_settings s on s.environment = c.environment where c.status = 'pending')::int as "couponsPending",
             (select count(*) from fiscal_coupons c join fiscal_settings s on s.environment = c.environment where c.status = 'rejected')::int as "couponsRejected",
             (select count(*) from fiscal_outages o join fiscal_devices d on d.id = o.device_id
               where o.ended_at is null and d.active and d.environment = coalesce((select environment from fiscal_settings), 'simulation'))::int as "outagesOpen",
             (select count(*) from journal_entries e where e.status = 'posted' and e.date between ${periodBounds(prev.year, prev.month).from}::date and ${periodBounds(prev.year, prev.month).to}::date)::int as "prevPosted",
             (select count(*) from fiscal_periods where year = ${prev.year} and month = ${prev.month} and status = 'closed')::int as "prevClosed",
             (select count(*) from journal_entries e where e.status = 'posted' and extract(year from e.date) = ${y - 1})::int as "lastYearPosted",
             (select count(*) from fiscal_years where year = ${y - 1})::int as "lastYearClosed",
             (select count(*) from client_documents where status = 'new')::int as "newDocuments",
             (select count(*) from document_requests where status = 'open')::int as "openRequests",
             (select count(*) from document_requests where status = 'open' and due_date < ${date}::date)::int as "overdueRequests"`)).rows;
    const t: Task[] = [];
    const add = (ok: boolean, key: string, count: number, label: string, href: string, tone: Task['tone'] = 'info') => {
      if (ok && count > 0) t.push({ key, label, count, href, tone });
    };
    add(can('fiscal.read'), 'couponsRejected', c.couponsRejected, 'Kuponë fiskalë të refuzuar nga ATK', 'fiscal?tab=coupons', 'warn');
    add(can('fiscal.read'), 'outagesOpen', c.outagesOpen, 'Arka fiskale jashtë funksionit: shitjet në bllokun rezervë', 'fiscal/backup', 'warn');
    add(can('fiscal.read'), 'couponsPending', c.couponsPending, 'Kuponë fiskalë që presin dërgimin te ATK', 'fiscal?tab=coupons', 'warn');
    const manages = can('documents.manage');
    add(manages, 'newDocuments', c.newDocuments, 'Dokumente të reja nga klienti', 'documents', 'warn');
    add(manages, 'overdueRequests', c.overdueRequests, 'Dokumente të kërkuara me afat të kaluar', 'documents?tab=requests', 'warn');
    add(!manages && can('documents.upload'), 'openRequests', c.openRequests, 'Dokumente që kërkon zyra e kontabilitetit', 'documents',
      c.overdueRequests > 0 ? 'warn' : 'info');
    add(can('bank.read'), 'unmatched', c.unmatched, 'Lëvizje bankare pa përputhje', 'bank', 'warn');
    add(can('invoices.read'), 'salesDrafts', c.salesDrafts, 'Fatura shitjeje në draft', 'sales');
    add(can('invoices.read'), 'purchaseDrafts', c.purchaseDrafts, 'Fatura blerjeje në draft', 'purchases');
    add(can('journal.read'), 'journalDrafts', c.journalDrafts, 'Regjistrime kontabël në draft', 'journal');
    add(can('period.close') && c.prevClosed === 0 && c.prevPosted > 0 && Number(date.slice(8)) > 20, 'periodOpen', 1,
      `Muaji ${monthName(prev.year, prev.month)} nuk është mbyllur`, 'periods');
    add(can('period.close') && c.lastYearClosed === 0 && c.lastYearPosted > 0, 'yearOpen', 1, `Viti ${y - 1} nuk është mbyllur`, 'periods');
    return t;
  }
}
