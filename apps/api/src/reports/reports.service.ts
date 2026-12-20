import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';

type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
type Balance = { id: string; code: string; name: string; type: AccountType; debit: string; credit: string };
export type ReportLine = { accountId: string | null; code: string; name: string; amount: string; previous?: string };
export type ReportGroup = { key: string; label: string; lines: ReportLine[]; total: string; previous?: string };

const D = (v: Decimal.Value) => new Decimal(v);
const money = (d: Decimal) => d.toFixed(2);
/** Viti para: e njëjta datë, një vit më herët (29 shkurti → 28 shkurt). */
const yearBefore = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

/** Afatet e vonesës për raportin e moshës së borxheve, në ditë pas afatit të pagesës. */
export const AGING_BUCKETS = [
  { key: 'current', label: 'Pa skaduar', max: 0 },
  { key: 'd30', label: '1–30 ditë', max: 30 },
  { key: 'd60', label: '31–60 ditë', max: 60 },
  { key: 'd90', label: '61–90 ditë', max: 90 },
  { key: 'older', label: 'Mbi 90 ditë', max: Infinity },
] as const;
type BucketKey = (typeof AGING_BUCKETS)[number]['key'];
const bucketOf = (days: number): BucketKey => AGING_BUCKETS.find((b) => days <= b.max)!.key;

/**
 * Raportet financiare. Të gjitha lexojnë vetëm regjistrimet e postuara. Kartelat e partnerëve dhe mosha e
 * borxheve ndërtohen nga faturat dhe pagesat e tyre, sepse rreshtat e librit nuk mbajnë partnerin; raporti
 * i moshës e krahason shumën me saldon e 1200/2100 që diferencat të duken.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly dbs: DbService) {}

  /** `withoutClosing`: pa regjistrimet e mbylljes së vitit dhe storno të tyre (për pasqyrën e të ardhurave). */
  private async balances(tx: Tx, from: string | null, to: string, withoutClosing = false): Promise<Balance[]> {
    const r = await tx.execute<Balance>(sql`
      select a.id, a.code, a.name, a.type,
             coalesce(sum(l.debit), 0)::text as debit, coalesce(sum(l.credit), 0)::text as credit
        from accounts a
        join journal_lines l on l.account_id = a.id
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
       where e.date <= ${to}::date and (${from}::date is null or e.date >= ${from}::date)
         and (not ${withoutClosing} or coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing')
       group by a.id
       order by a.code`);
    return r.rows;
  }

  /** Shuma me shenjën natyrore të llogarisë: asetet dhe shpenzimet debi, të tjerat kredi. */
  private natural(b: Balance) {
    const dc = D(b.debit).minus(b.credit);
    return b.type === 'asset' || b.type === 'expense' ? dc : dc.neg();
  }

  /** Fitimi = të hyrat − shpenzimet për një periudhë. */
  private result(rows: Balance[]) {
    return rows.reduce((s, b) => (b.type === 'revenue' ? s.plus(this.natural(b)) : b.type === 'expense' ? s.minus(this.natural(b)) : s), D(0));
  }

  /** Pasqyra e të ardhurave (fitimi ose humbja) për periudhën, me krahasim me të njëjtën periudhë një vit më parë. */
  incomeStatement(ctx: BusinessContext, from: string, to: string, compare: boolean) {
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const cur = await this.balances(tx, from, to, true);
      const prev = compare ? await this.balances(tx, yearBefore(from), yearBefore(to), true) : [];
      const prevById = new Map(prev.map((b) => [b.id, b]));
      const ids = new Map([...cur, ...prev].map((b) => [b.id, b]));

      const group = (key: string, label: string, pick: (b: Balance) => boolean): ReportGroup & { t: Decimal; p: Decimal } => {
        let t = D(0);
        let p = D(0);
        const lines = [...ids.values()].filter(pick).sort((a, b) => a.code.localeCompare(b.code)).map((b) => {
          const c = cur.find((x) => x.id === b.id);
          const amount = c ? this.natural(c) : D(0);
          const pv = prevById.get(b.id);
          const previous = pv ? this.natural(pv) : D(0);
          t = t.plus(amount);
          p = p.plus(previous);
          return { accountId: b.id, code: b.code, name: b.name, amount: money(amount), ...(compare && { previous: money(previous) }) };
        }).filter((l) => l.amount !== '0.00' || (compare && l.previous !== '0.00'));
        return { key, label, lines, total: money(t), ...(compare && { previous: money(p) }), t, p };
      };
      const isCogs = (b: Balance) => b.type === 'expense' && b.code.startsWith('51');
      const revenue = group('revenue', 'Të hyrat', (b) => b.type === 'revenue');
      const cogs = group('cogs', 'Kosto e mallrave të shitura', isCogs);
      const expenses = group('expenses', 'Shpenzimet e veprimtarisë', (b) => b.type === 'expense' && !isCogs(b));
      const gross = revenue.t.minus(cogs.t);
      const gp = revenue.p.minus(cogs.p);
      const net = gross.minus(expenses.t);
      const np = gp.minus(expenses.p);
      const strip = ({ t: _t, p: _p, ...g }: ReportGroup & { t: Decimal; p: Decimal }) => g;
      return {
        from, to,
        previousFrom: compare ? yearBefore(from) : null,
        previousTo: compare ? yearBefore(to) : null,
        groups: [strip(revenue), strip(cogs), strip(expenses)],
        grossProfit: money(gross),
        netResult: money(net),
        ...(compare && { previousGrossProfit: money(gp), previousNetResult: money(np) }),
      };
    });
  }

  /**
   * Bilanci i gjendjes në një datë. Rezultati i vitit dhe i viteve të kaluara të pambyllura shfaqen si rreshta të
   * kapitalit, të llogaritur nga llogaritë e të hyrave dhe shpenzimeve; vitet e mbyllura janë tashmë në 3200.
   */
  balanceSheet(ctx: BusinessContext, date: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await this.balances(tx, null, date);
      const yearStart = `${date.slice(0, 4)}-01-01`;
      const thisYear = this.result(await this.balances(tx, yearStart, date));
      const prior = this.result(rows).minus(thisYear);

      const lines = (pick: (b: Balance) => boolean): ReportLine[] =>
        rows.filter(pick).map((b) => ({ accountId: b.id, code: b.code, name: b.name, amount: money(this.natural(b)) })).filter((l) => l.amount !== '0.00');
      const group = (key: string, label: string, ls: ReportLine[]): ReportGroup => ({
        key, label, lines: ls, total: money(ls.reduce((s, l) => s.plus(l.amount), D(0))),
      });
      const nonCurrent = (b: Balance) => b.code >= '16' && b.code < '2';
      const equityLines = lines((b) => b.type === 'equity');
      if (!prior.isZero()) equityLines.push({ accountId: null, code: '', name: 'Rezultati i viteve të kaluara (pa u mbyllur)', amount: money(prior) });
      if (!thisYear.isZero()) equityLines.push({ accountId: null, code: '', name: `Rezultati i vitit ${date.slice(0, 4)}`, amount: money(thisYear) });

      const assets = [
        group('nonCurrentAssets', 'Asetet afatgjata', lines((b) => b.type === 'asset' && nonCurrent(b))),
        group('currentAssets', 'Asetet afatshkurtra', lines((b) => b.type === 'asset' && !nonCurrent(b))),
      ];
      const liabilities = [group('liabilities', 'Detyrimet', lines((b) => b.type === 'liability'))];
      const equity = [group('equity', 'Kapitali', equityLines)];
      const sum = (gs: ReportGroup[]) => gs.reduce((s, g) => s.plus(g.total), D(0));
      const totalAssets = sum(assets);
      const totalLiabEq = sum(liabilities).plus(sum(equity));
      return {
        date, assets, liabilities, equity,
        totalAssets: money(totalAssets),
        totalLiabilitiesAndEquity: money(totalLiabEq),
        balanced: totalAssets.eq(totalLiabEq),
      };
    });
  }

  /** Lëvizja debi − kredi e çdo llogarie në periudhë, me ose pa regjistrimet e mbylljes (dhe stornot e tyre). */
  private async movements(tx: Tx, from: string, to: string) {
    const r = await tx.execute<{ id: string; code: string; name: string; type: AccountType; all: string; closing: string; opening: string }>(sql`
      select a.id, a.code, a.name, a.type,
             coalesce(sum(l.debit - l.credit), 0)::numeric(18,2)::text as all,
             coalesce(sum(l.debit - l.credit) filter (where x.src = 'closing'), 0)::numeric(18,2)::text as closing,
             coalesce(sum(l.debit - l.credit) filter (where x.src = 'opening'), 0)::numeric(18,2)::text as opening
        from accounts a
        join journal_lines l on l.account_id = a.id
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        cross join lateral (select coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) as src) x
       where e.date between ${from}::date and ${to}::date
       group by a.id order by a.code`);
    // `other`: pa mbylljen e vitit dhe pa gjendjen fillestare të sjellë nga sistemi i vjetër
    return r.rows.map((x) => ({ ...x, all: D(x.all), closing: D(x.closing), opening: D(x.opening), other: D(x.all).minus(x.closing).minus(x.opening) }));
  }

  private async cashBalance(tx: Tx, date: string) {
    const r = await tx.execute<{ b: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::numeric(18,2)::text as b
        from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted' join accounts a on a.id = l.account_id
       where a.code like '11%' and e.date <= ${date}::date`);
    return D(r.rows[0].b);
  }

  /**
   * Pasqyra e rrjedhës së parasë (metoda indirekte). Nis nga rezultati i periudhës, shton shpenzimet pa para (amortizimi)
   * dhe ndryshimet e kapitalit punues; investimet janë asetet afatgjata (16xx), financimi kreditë (25xx) dhe kapitali
   * (pa mbylljen e vitit). Çdo llogari jashtë arkës dhe bankës (11xx) hyn në një grup, kështu totali barazohet gjithmonë
   * me ndryshimin e parasë.
   */
  cashFlow(ctx: BusinessContext, from: string, to: string) {
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const all = await this.movements(tx, from, to);
      const rows = all.filter((r) => !r.code.startsWith('11'));
      // Pa regjistrimet e mbylljes: ato vetëm bartin rezultatin brenda kapitalit dhe balancohen mes tyre.
      const effect = (r: { other: Decimal }) => r.other.neg();
      const result = rows.filter((r) => r.type === 'revenue' || r.type === 'expense').reduce((a, r) => a.plus(effect(r)), D(0));
      const line = (r: (typeof rows)[number], name?: string): ReportLine => ({ accountId: r.id, code: r.code, name: name ?? r.name, amount: money(effect(r)) });
      const isDep = (r: { code: string; type: string }) => r.type === 'asset' && r.code.startsWith('169');
      const isInvest = (r: { code: string; type: string }) => r.type === 'asset' && r.code.startsWith('16') && !isDep(r);
      const isFinance = (r: { code: string; type: string }) => r.type === 'equity' || (r.type === 'liability' && r.code.startsWith('25'));
      const bs = rows.filter((r) => r.type === 'asset' || r.type === 'liability' || r.type === 'equity');

      const nonCash = bs.filter(isDep).map((r) => line(r, `${r.name} (amortizimi i periudhës)`)).filter((l) => l.amount !== '0.00');
      const working = bs.filter((r) => !isDep(r) && !isInvest(r) && !isFinance(r)).map((r) => line(r, `Ndryshimi në ${r.name.toLowerCase()}`)).filter((l) => l.amount !== '0.00');
      const investing = bs.filter(isInvest).map((r) => line(r, `${effect(r).isNeg() ? 'Blerja' : 'Shitja'}: ${r.name.toLowerCase()}`)).filter((l) => l.amount !== '0.00');
      const financing = bs.filter(isFinance).map((r) => line(r)).filter((l) => l.amount !== '0.00');
      const sum = (ls: ReportLine[]) => ls.reduce((a, l) => a.plus(l.amount), D(0));
      const operating = result.plus(sum(nonCash)).plus(sum(working));
      const inv = sum(investing);
      const fin = sum(financing);
      const net = operating.plus(inv).plus(fin);

      const prevDay = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)) - 1)).toISOString().slice(0, 10);
      // Gjendja fillestare e sjellë brenda periudhës (regjistrimi "opening") është pjesë e parasë në fillim.
      const brought = all.filter((r) => r.code.startsWith('11')).reduce((a, r) => a.plus(r.opening), D(0));
      const opening = (await this.cashBalance(tx, prevDay)).plus(brought);
      const closing = await this.cashBalance(tx, to);
      return {
        from, to,
        netResult: money(result),
        groups: [
          { key: 'operating', label: 'Rrjedha e parasë nga veprimtaria', lines: [{ accountId: null, code: '', name: 'Rezultati i periudhës', amount: money(result) }, ...nonCash, ...working], total: money(operating) },
          { key: 'investing', label: 'Rrjedha e parasë nga investimet', lines: investing, total: money(inv) },
          { key: 'financing', label: 'Rrjedha e parasë nga financimi', lines: financing, total: money(fin) },
        ] satisfies ReportGroup[],
        netChange: money(net),
        openingCash: money(opening),
        closingCash: money(closing),
        /** Kontrolli: paraja fillestare + ndryshimi = paraja përfundimtare (arka dhe banka, 11xx) */
        reconciled: opening.plus(net).eq(closing),
      };
    });
  }

  /**
   * Pasqyra e ndryshimeve në kapital: gjendja fillestare, rezultati i periudhës, mbyllja e vitit (bartja e rezultatit)
   * dhe ndryshimet e tjera (kontributet, tërheqjet, dividendët) për çdo llogari të kapitalit, me kolonën e rezultatit
   * ende të pambyllur (të hyrat − shpenzimet).
   */
  equityChanges(ctx: BusinessContext, from: string, to: string) {
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const prevDay = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)) - 1)).toISOString().slice(0, 10);
      const before = await this.balances(tx, null, prevDay);
      const moves = await this.movements(tx, from, to);
      const equityAccounts = new Map<string, { id: string; code: string; name: string }>();
      for (const r of [...before, ...moves]) if (r.type === 'equity') equityAccounts.set(r.id, { id: r.id, code: r.code, name: r.name });
      const cols = [...equityAccounts.values()].sort((a, b) => a.code.localeCompare(b.code));
      const credit = (debitMinusCredit: Decimal) => debitMinusCredit.neg();

      // Gjendja fillestare e sjellë brenda periudhës hyn te gjendja në fillim.
      const openingOf = (id: string) => { const b = before.find((x) => x.id === id); return (b ? D(b.credit).minus(b.debit) : D(0)).minus(mv(id)?.opening ?? D(0)); };
      const unclosedOpening = this.result(before).minus(moves.filter((r) => r.type === 'revenue' || r.type === 'expense').reduce((a, r) => a.plus(r.opening), D(0)));
      const pl = moves.filter((r) => r.type === 'revenue' || r.type === 'expense');
      const periodResult = pl.reduce((a, r) => a.minus(r.other), D(0));
      const closedOut = pl.reduce((a, r) => a.minus(r.closing), D(0)); // e hyra − shpenzimi i mbyllur (negativ i rezultatit të bartur)
      const mv = (id: string) => moves.find((x) => x.id === id);

      type Cell = string;
      const row = (label: string, perAccount: (id: string) => Decimal, unclosed: Decimal, style?: 'total') => {
        const cells: Record<string, Cell> = {};
        let total = unclosed;
        for (const c of cols) { const v = perAccount(c.id); cells[c.id] = money(v); total = total.plus(v); }
        return { label, cells, unclosed: money(unclosed), total: money(total), style };
      };
      const opening = row(`Gjendja në fillim (${prevDay})`, openingOf, unclosedOpening, 'total');
      const result = row('Rezultati i periudhës', () => D(0), periodResult);
      const closing = row('Mbyllja e vitit: bartja e rezultatit', (id) => credit(mv(id)?.closing ?? D(0)), closedOut);
      const other = row('Ndryshime të tjera (kontributet, tërheqjet, dividendët)', (id) => credit(mv(id)?.other ?? D(0)), D(0));
      const end = row(`Gjendja më ${to}`, (id) => openingOf(id).plus(credit(mv(id)?.closing ?? D(0))).plus(credit(mv(id)?.other ?? D(0))), unclosedOpening.plus(periodResult).plus(closedOut), 'total');
      return { from, to, columns: cols, rows: [opening, result, closing, other, end] };
    });
  }

  /** Kartela e llogarisë: saldo fillestare, lëvizjet një nga një dhe saldo pas çdo rreshti (debi − kredi). */
  accountLedger(ctx: BusinessContext, accountId: string, from: string, to: string) {
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const acc = await tx.execute<{ id: string; code: string; name: string; type: AccountType }>(
        sql`select id, code, name, type from accounts where id = ${accountId}`);
      const account = acc.rows[0];
      if (!account) throw new NotFoundException('Llogaria nuk u gjet');
      const before = await tx.execute<{ d: string; c: string }>(sql`
        select coalesce(sum(l.debit), 0)::text as d, coalesce(sum(l.credit), 0)::text as c
          from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
         where l.account_id = ${accountId} and e.date < ${from}::date`);
      const opening = D(before.rows[0].d).minus(before.rows[0].c);
      const r = await tx.execute<{ entryId: string; number: number; date: string; source: string; description: string; memo: string | null; debit: string; credit: string }>(sql`
        select e.id as "entryId", e.number, e.date::text as date, e.source, e.description, l.memo,
               l.debit::text as debit, l.credit::text as credit
          from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
         where l.account_id = ${accountId} and e.date between ${from}::date and ${to}::date
         order by e.date, e.number, l.line_no`);
      let bal = opening;
      let td = D(0);
      let tc = D(0);
      const lines = r.rows.map((x) => {
        bal = bal.plus(x.debit).minus(x.credit);
        td = td.plus(x.debit);
        tc = tc.plus(x.credit);
        return { ...x, balance: money(bal) };
      });
      return { account, from, to, opening: money(opening), lines, totalDebit: money(td), totalCredit: money(tc), closing: money(bal) };
    });
  }

  /**
   * Kartela e partnerit: faturat (debi për klientin, kredi për furnitorin), anulimet dhe pagesat nga banka e arka.
   * Saldo pozitive: klienti na detyrohet, përkatësisht ne i detyrohemi furnitorit.
   */
  partnerStatement(ctx: BusinessContext, partnerId: string, kind: 'sales' | 'purchase', from: string, to: string) {
    if (from > to) throw new BadRequestException('Data "nga" është pas datës "deri"');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await tx.execute<{ id: string; name: string; nui: string | null; address: string | null; city: string | null }>(
        sql`select id, name, nui, address, city from partners where id = ${partnerId}`);
      const partner = p.rows[0];
      if (!partner) throw new NotFoundException('Partneri nuk u gjet');
      // charge: rrit borxhin (fatura); settle: e ul (pagesa, anulimi)
      const r = await tx.execute<{ date: string; type: 'invoice' | 'opening' | 'cancellation' | 'payment'; invoiceId: string; number: string; reference: string | null; charge: string; settle: string }>(sql`
        with ev as (
          select i.issue_date as date, case when i.opening then 'opening' else 'invoice' end as type, i.id as "invoiceId", i.number,
                 null::text as reference, i.total as charge, 0::numeric as settle, 0 as ord
            from invoices i
           where i.partner_id = ${partnerId} and i.kind = ${kind} and i.status <> 'draft'
             and not (i.opening and i.status = 'cancelled')
          union all
          select e.date, 'cancellation', i.id, i.number, null, 0, i.total, 1
            from invoices i join journal_entries e on e.id = i.reversal_entry_id
           where i.partner_id = ${partnerId} and i.kind = ${kind} and i.status = 'cancelled' and not i.opening
          union all
          select pay.date, 'payment', i.id, i.number,
                 coalesce(cd.number, 'Notë krediti ' || cn.number, 'Banka' || coalesce(': ' || nullif(bt.description, ''), ''))
                   || case when pay.farmer_tax is null then '' else ' · neto ' || (pay.amount - pay.farmer_tax)::text || ' + tatim ' || pay.farmer_tax::text end,
                 0, pay.amount, 2
            from invoice_payments pay
            join invoices i on i.id = pay.invoice_id
            left join cash_documents cd on cd.id = pay.cash_document_id
            left join credit_notes cn on cn.id = pay.credit_note_id
            left join bank_transactions bt on bt.id = pay.bank_transaction_id
           where i.partner_id = ${partnerId} and i.kind = ${kind}
        )
        select date::text as date, type, "invoiceId", number, reference, charge::text as charge, settle::text as settle
          from ev where date <= ${to}::date
         order by date, ord, number`);
      let opening = D(0);
      let bal = D(0);
      let tCharge = D(0);
      let tSettle = D(0);
      const lines: (typeof r.rows[number] & { balance: string })[] = [];
      for (const x of r.rows) {
        bal = bal.plus(x.charge).minus(x.settle);
        if (x.date < from) {
          opening = bal;
          continue;
        }
        tCharge = tCharge.plus(x.charge);
        tSettle = tSettle.plus(x.settle);
        lines.push({ ...x, charge: money(D(x.charge)), settle: money(D(x.settle)), balance: money(bal) });
      }
      return { partner, kind, from, to, opening: money(opening), lines, totalCharge: money(tCharge), totalSettle: money(tSettle), closing: money(bal) };
    });
  }

  /** Mosha e borxheve: faturat e papaguara në datën e dhënë, sipas ditëve pas afatit, të grupuara sipas partnerit. */
  aging(ctx: BusinessContext, kind: 'sales' | 'purchase', date: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute<{ id: string; number: string; issueDate: string; dueDate: string | null; partnerId: string; partnerName: string; total: string; remaining: string; days: number }>(sql`
        select i.id, i.number, i.issue_date::text as "issueDate", i.due_date::text as "dueDate",
               p.id as "partnerId", p.name as "partnerName", i.total::text as total,
               (i.total - coalesce((select sum(x.amount) from invoice_payments x where x.invoice_id = i.id and x.date <= ${date}::date), 0))::text as remaining,
               (${date}::date - coalesce(i.due_date, i.issue_date))::int as days
          from invoices i join partners p on p.id = i.partner_id
         where i.kind = ${kind} and i.issue_date <= ${date}::date
           and (i.status = 'issued' or (i.status = 'cancelled' and not i.opening
                and (select e.date from journal_entries e where e.id = i.reversal_entry_id) > ${date}::date))
         order by p.name, i.issue_date, i.number`);
      const zero = () => Object.fromEntries(AGING_BUCKETS.map((b) => [b.key, D(0)])) as Record<BucketKey, Decimal>;
      const out = (t: Record<BucketKey, Decimal>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, money(v)])) as Record<BucketKey, string>;
      const partners = new Map<string, { partnerId: string; partnerName: string; t: Record<BucketKey, Decimal>; total: Decimal; invoices: object[] }>();
      const totals = zero();
      let total = D(0);
      for (const i of r.rows) {
        const rem = D(i.remaining);
        if (rem.lte(0)) continue;
        const bucket = bucketOf(i.days);
        let p = partners.get(i.partnerId);
        if (!p) partners.set(i.partnerId, (p = { partnerId: i.partnerId, partnerName: i.partnerName, t: zero(), total: D(0), invoices: [] }));
        p.t[bucket] = p.t[bucket].plus(rem);
        p.total = p.total.plus(rem);
        p.invoices.push({ id: i.id, number: i.number, issueDate: i.issueDate, dueDate: i.dueDate, total: i.total, remaining: money(rem), daysOverdue: Math.max(i.days, 0), bucket });
        totals[bucket] = totals[bucket].plus(rem);
        total = total.plus(rem);
      }
      const code = kind === 'sales' ? CONTROL_ACCOUNTS.receivables : CONTROL_ACCOUNTS.payables;
      const led = await tx.execute<{ b: string }>(sql`
        select coalesce(sum(l.debit - l.credit), 0)::text as b
          from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          join accounts a on a.id = l.account_id
         where a.code = ${code} and e.date <= ${date}::date`);
      const ledger = kind === 'sales' ? D(led.rows[0].b) : D(led.rows[0].b).neg();
      return {
        kind, date,
        buckets: AGING_BUCKETS.map(({ key, label }) => ({ key, label })),
        partners: [...partners.values()].map(({ t, total: pt, ...p }) => ({ ...p, buckets: out(t), total: money(pt) })),
        totals: out(totals),
        total: money(total),
        ledgerAccount: code,
        ledgerBalance: money(ledger),
        difference: money(ledger.minus(total)),
      };
    });
  }
}
