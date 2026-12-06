import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, depreciationLines, depreciationRuns, fixedAssets, journalEntries, users } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import {
  TAX_CATEGORIES, TAX_CATEGORY_KEYS, depreciable, dueThrough, firstOfNextMonth, monthEndOf, monthIndex, monthStart, schedule, taxDepreciation,
  type AssetTerms,
} from './depreciation';

const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër me deri në 2 decimale');
const rate = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Norma është përqindje nga 0 deri në 100');

export const AssetSchema = z.object({
  name: z.string().trim().min(1, 'Shëno emrin e asetit').max(160),
  accountId: z.uuid('Zgjidh llogarinë e asetit'),
  acquisitionDate: z.iso.date(),
  cost: money.refine((v) => Number(v) > 0, 'Kosto duhet të jetë pozitive'),
  salvage: money.default('0'),
  lifeMonths: z.coerce.number().int('Jeta në muaj është numër i plotë').min(1, 'Jeta është të paktën 1 muaj').max(1200),
  /** Muaji i parë i amortizimit; i paracaktuar: muaji pas blerjes */
  depreciationStart: z.iso.date().optional(),
  openingAccumulated: money.default('0'),
  taxCategory: z.enum(TAX_CATEGORY_KEYS, 'Zgjidh kategorinë tatimore'),
  taxRate: rate.optional(),
  notes: z.string().trim().max(1000).nullish().transform((v) => v || null),
});
export type AssetInput = z.infer<typeof AssetSchema>;
export const AssetUpdateSchema = AssetSchema.partial();

export const RunSchema = z.object({
  year: z.coerce.number().int().min(2019).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
export const DisposeSchema = z.object({
  date: z.iso.date(),
  reason: z.string().trim().max(200).nullish().transform((v) => v || null),
});

const ASSET_ACCOUNTS = { expense: '5500', accumulated: '1690', loss: '5900' } as const;
const period = (year: number, month: number) => `${String(month).padStart(2, '0')}/${year}`;
const assetNo = (n: number) => `AF-${String(n).padStart(4, '0')}`;

type AssetRow = typeof fixedAssets.$inferSelect;
type Posted = { posted: Decimal; lastMonth: number | null };

@Injectable()
export class AssetsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  taxCategories() {
    return TAX_CATEGORIES;
  }

  // ---------- Regjistri ----------

  list(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select({ a: fixedAssets, code: accounts.code, accountName: accounts.name })
        .from(fixedAssets).innerJoin(accounts, eq(accounts.id, fixedAssets.accountId)).orderBy(asc(fixedAssets.number));
      const posted = await this.postedByAsset(tx);
      const assets = rows.map(({ a, code, accountName }) => this.view(a, posted.get(a.id), { code, name: accountName }));
      const active = assets.filter((a) => a.status === 'active');
      const sum = (xs: typeof assets, k: 'cost' | 'accumulated' | 'bookValue') => xs.reduce((t, x) => t.plus(x[k]), new Decimal(0)).toFixed(2);
      return {
        assets,
        totals: { cost: sum(active, 'cost'), accumulated: sum(active, 'accumulated'), bookValue: sum(active, 'bookValue') },
        ledgerCheck: await this.ledgerCheck(tx, active),
        nextRun: await this.nextRunMonth(tx),
      };
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const a = await this.loadAsset(tx, id);
      const [acc] = await tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.id, a.accountId));
      const posted = (await this.postedByAsset(tx, id)).get(id);
      const lines = await tx.execute<{ fromMonth: string; toMonth: string; amount: string; runId: string | null; entryNumber: number | null; entryId: string }>(sql`
        select l.from_month::text as "fromMonth", l.to_month::text as "toMonth", l.amount::text as amount, l.run_id as "runId",
               e.number as "entryNumber", e.id as "entryId"
          from depreciation_lines l
          left join depreciation_runs r on r.id = l.run_id
          join journal_entries e on e.id = coalesce(r.journal_entry_id, l.disposal_entry_id)
         where l.asset_id = ${id} and (l.run_id is null or r.status = 'posted')
         order by l.from_month`);
      let disposal = null;
      if (a.disposalEntryId) {
        const [e] = await tx.select({ id: journalEntries.id, number: journalEntries.number, description: journalEntries.description })
          .from(journalEntries).where(eq(journalEntries.id, a.disposalEntryId));
        disposal = e;
      }
      return { ...this.view(a, posted, acc), schedule: schedule(a), postings: lines.rows, disposal };
    });
  }

  create(ctx: BusinessContext, input: AssetInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const values = this.normalize(input);
      await this.checkAccount(tx, values.accountId);
      const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(number), 0) + 1 as next from fixed_assets`)).rows;
      const [row] = await tx.insert(fixedAssets).values({ ...values, businessId: ctx.businessId, number: next, createdBy: ctx.userId })
        .returning({ id: fixedAssets.id });
      await this.ledger.audit(tx, ctx, 'create', 'fixed_asset', row.id, values);
      return row;
    }).then((r) => this.get(ctx, r.id));
  }

  update(ctx: BusinessContext, id: string, input: Partial<AssetInput>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const a = await this.loadAsset(tx, id);
      if (a.status === 'disposed') throw new BadRequestException('Aseti i nxjerrë nga përdorimi nuk ndryshon');
      const merged = this.normalize({
        name: a.name, accountId: a.accountId, acquisitionDate: a.acquisitionDate, cost: a.cost, salvage: a.salvage, lifeMonths: a.lifeMonths,
        depreciationStart: input.acquisitionDate && !input.depreciationStart ? undefined : a.depreciationStart,
        openingAccumulated: a.openingAccumulated, taxCategory: a.taxCategory as AssetInput['taxCategory'],
        taxRate: input.taxCategory && !input.taxRate ? undefined : a.taxRate, notes: a.notes, ...input,
      });
      const started = (await this.postedByAsset(tx, id)).has(id);
      const locked = ['accountId', 'acquisitionDate', 'cost', 'salvage', 'lifeMonths', 'depreciationStart', 'openingAccumulated'] as const;
      if (started && locked.some((k) => String(merged[k]) !== String(a[k]))) {
        throw new BadRequestException('Aseti ka amortizim të postuar: kosto, llogaria, jeta dhe fillimi nuk ndryshojnë. Anulo amortizimin për t’i ndryshuar.');
      }
      if (merged.accountId !== a.accountId) await this.checkAccount(tx, merged.accountId);
      await tx.update(fixedAssets).set(merged).where(eq(fixedAssets.id, id));
      await this.ledger.audit(tx, ctx, 'update', 'fixed_asset', id, input);
    }).then(() => this.get(ctx, id));
  }

  remove(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const a = await this.loadAsset(tx, id);
      if ((await this.postedByAsset(tx, id)).has(id) || a.status !== 'active') {
        throw new BadRequestException('Aseti me amortizim të postuar nuk fshihet; nxirre nga përdorimi');
      }
      await tx.delete(fixedAssets).where(eq(fixedAssets.id, id));
      await this.ledger.audit(tx, ctx, 'delete', 'fixed_asset', id, { number: a.number, name: a.name });
    });
  }

  // ---------- Amortizimi mujor ----------

  preview(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.compute(tx, year, month));
  }

  createRun(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const c = await this.compute(tx, year, month);
      if (c.blocked) throw new BadRequestException(c.blocked);
      if (!c.lines.length) throw new BadRequestException(`Nuk ka asgjë për të amortizuar deri në ${period(year, month)}`);
      const acc = await this.assetAccounts(tx);
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: monthEndOf(year * 12 + month - 1),
        description: `Amortizimi i aseteve fikse për ${period(year, month)} (${c.lines.length} asete)`,
        source: 'assets', post: true,
        lines: [
          { accountId: acc.expense, debit: c.total, credit: '0', memo: 'Shpenzimi i amortizimit' },
          { accountId: acc.accumulated, debit: '0', credit: c.total, memo: 'Amortizimi i akumuluar' },
        ],
      });
      const [run] = await tx.insert(depreciationRuns).values({
        businessId: ctx.businessId, year, month, total: c.total, journalEntryId: entryId, createdBy: ctx.userId,
      }).returning({ id: depreciationRuns.id });
      await tx.insert(depreciationLines).values(c.lines.map((l) => ({
        businessId: ctx.businessId, assetId: l.assetId, runId: run.id, fromMonth: l.fromMonth, toMonth: l.toMonth, amount: l.amount,
      })));
      await this.ledger.audit(tx, ctx, 'create', 'depreciation_run', run.id, { year, month, total: c.total });
      return this.loadRun(tx, run.id);
    });
  }

  listRuns(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select({ r: depreciationRuns, entryNumber: journalEntries.number, by: users.fullName })
        .from(depreciationRuns)
        .innerJoin(journalEntries, eq(journalEntries.id, depreciationRuns.journalEntryId))
        .innerJoin(users, eq(users.id, depreciationRuns.createdBy))
        .orderBy(desc(depreciationRuns.year), desc(depreciationRuns.month), desc(depreciationRuns.createdAt));
      const counts = await tx.execute<{ runId: string; n: number }>(sql`select run_id as "runId", count(*)::int as n from depreciation_lines where run_id is not null group by run_id`);
      const n = new Map(counts.rows.map((c) => [c.runId, c.n]));
      return rows.map(({ r, entryNumber, by }) => ({ ...r, entryNumber, createdByName: by, assetCount: n.get(r.id) ?? 0 }));
    });
  }

  getRun(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadRun(tx, id));
  }

  /** Anulohet vetëm amortizimi i fundit i postuar, me storno në datën e tij (ose në datën e dhënë nëse muaji është mbyllur). */
  cancelRun(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [run] = await tx.select().from(depreciationRuns).where(eq(depreciationRuns.id, id));
      if (!run) throw new NotFoundException('Amortizimi nuk u gjet');
      if (run.status === 'cancelled') throw new BadRequestException('Amortizimi është anuluar tashmë');
      const [later] = await tx.select({ id: depreciationRuns.id }).from(depreciationRuns).where(and(
        eq(depreciationRuns.status, 'posted'),
        sql`${depreciationRuns.year} * 12 + ${depreciationRuns.month} > ${run.year * 12 + run.month}`,
      ));
      if (later) throw new BadRequestException('Anulo së pari amortizimin e muajve më të vonë');
      const disposed = await tx.execute<{ number: number }>(sql`
        select f.number from depreciation_lines l join fixed_assets f on f.id = l.asset_id
         where l.run_id = ${id} and f.status = 'disposed' order by f.number`);
      if (disposed.rows.length) {
        throw new BadRequestException(`Amortizimi përfshin asete të nxjerra nga përdorimi (${disposed.rows.map((r) => assetNo(r.number)).join(', ')}) dhe nuk anulohet`);
      }
      const reversalId = await this.ledger.reverseInTx(tx, ctx, run.journalEntryId, date, `Anulim i amortizimit për ${period(run.year, run.month)}`);
      await tx.update(depreciationRuns).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(depreciationRuns.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'depreciation_run', id, { date });
      return this.loadRun(tx, id);
    });
  }

  // ---------- Nxjerrja nga përdorimi ----------

  /**
   * Amortizimi deri në muajin e nxjerrjes, pastaj: Dr 1690 i akumuluari, Dr 5900 vlera neto e mbetur, Cr 16xx kosto.
   * Të hyrat nga shitja (nëse ka) faturohen veç, në 4900.
   */
  dispose(ctx: BusinessContext, id: string, input: z.infer<typeof DisposeSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const a = await this.loadAsset(tx, id);
      if (a.status === 'disposed') throw new BadRequestException('Aseti është nxjerrë tashmë nga përdorimi');
      if (input.date < a.acquisitionDate) throw new BadRequestException('Data e nxjerrjes është para datës së blerjes');
      const p = (await this.postedByAsset(tx, id)).get(id) ?? { posted: new Decimal(0), lastMonth: null };
      const idx = monthIndex(input.date);
      if (p.lastMonth !== null && p.lastMonth > idx) {
        throw new BadRequestException(`Aseti është amortizuar deri në ${monthStart(p.lastMonth).slice(5, 7)}/${monthStart(p.lastMonth).slice(0, 4)}; anulo amortizimin e muajve pas nxjerrjes`);
      }
      const due = dueThrough(a, idx, p.posted, p.lastMonth);
      const catchUp = due?.amount ?? new Decimal(0);
      const accumulated = new Decimal(a.openingAccumulated).plus(p.posted).plus(catchUp);
      const bookValue = new Decimal(a.cost).minus(accumulated);
      const acc = await this.assetAccounts(tx);
      const label = `${assetNo(a.number)} ${a.name}`;
      const lines = [
        { accountId: acc.expense, debit: catchUp.toFixed(2), credit: '0', memo: 'Amortizimi deri në muajin e nxjerrjes' },
        { accountId: acc.accumulated, debit: '0', credit: catchUp.toFixed(2), memo: 'Amortizimi deri në muajin e nxjerrjes' },
        { accountId: acc.accumulated, debit: accumulated.toFixed(2), credit: '0', memo: 'Mbyllja e amortizimit të akumuluar' },
        { accountId: acc.loss, debit: bookValue.toFixed(2), credit: '0', memo: 'Vlera neto e mbetur' },
        { accountId: a.accountId, debit: '0', credit: new Decimal(a.cost).toFixed(2), memo: 'Kosto e asetit' },
      ].filter((l) => !new Decimal(l.debit).isZero() || !new Decimal(l.credit).isZero());
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.date, description: `Nxjerrja nga përdorimi: ${label}${input.reason ? ` (${input.reason})` : ''}`, source: 'assets', post: true, lines,
      });
      if (due) {
        await tx.insert(depreciationLines).values({
          businessId: ctx.businessId, assetId: id, disposalEntryId: entryId, fromMonth: due.fromMonth, toMonth: due.toMonth, amount: due.amount.toFixed(2),
        });
      }
      await tx.update(fixedAssets).set({ status: 'disposed', disposedAt: input.date, disposalEntryId: entryId }).where(eq(fixedAssets.id, id));
      await this.ledger.audit(tx, ctx, 'dispose', 'fixed_asset', id, { ...input, catchUp: catchUp.toFixed(2), bookValue: bookValue.toFixed(2) });
    }).then(() => this.get(ctx, id));
  }

  // ---------- Raporti tatimor ----------

  taxReport(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.taxReportTx(tx, year));
  }

  async taxReportTx(tx: Tx, year: number) {
    {
      const rows = await tx.select().from(fixedAssets).where(and(
        sql`${fixedAssets.acquisitionDate} <= ${`${year}-12-31`}::date`,
        sql`(${fixedAssets.disposedAt} is null or ${fixedAssets.disposedAt} >= ${`${year}-01-01`}::date)`,
      )).orderBy(asc(fixedAssets.number));
      const booked = await tx.execute<{ assetId: string; amount: string }>(sql`
        select l.asset_id as "assetId", sum(l.amount)::text as amount
          from depreciation_lines l left join depreciation_runs r on r.id = l.run_id
         where (l.run_id is null or r.status = 'posted') and extract(year from l.to_month) = ${year}
         group by l.asset_id`);
      const book = new Map(booked.rows.map((b) => [b.assetId, b.amount]));
      const assets = rows.map((a) => ({
        id: a.id, number: a.number, name: a.name, taxCategory: a.taxCategory, taxRate: a.taxRate, cost: a.cost,
        acquisitionDate: a.acquisitionDate, disposedAt: a.disposedAt, lowValue: new Decimal(a.cost).lte(1000),
        book: book.get(a.id) ?? '0.00', ...taxDepreciation(a.cost, a.taxRate, a.acquisitionDate, a.disposedAt, year),
      }));
      const categories = TAX_CATEGORIES.map((c) => {
        const xs = assets.filter((a) => a.taxCategory === c.key);
        const s = (k: 'cost' | 'amount' | 'book' | 'after') => xs.reduce((t, x) => t.plus(x[k]), new Decimal(0)).toFixed(2);
        return { ...c, count: xs.length, cost: s('cost'), tax: s('amount'), book: s('book'), taxAccumulated: s('after') };
      }).filter((c) => c.count > 0);
      const total = (k: 'tax' | 'book') => categories.reduce((t, c) => t.plus(c[k]), new Decimal(0)).toFixed(2);
      return { year, assets, categories, totals: { tax: total('tax'), book: total('book'), difference: new Decimal(total('tax')).minus(total('book')).toFixed(2) } };
    }
  }

  // ---------- Ndihmëse ----------

  private normalize(input: AssetInput) {
    const start = input.depreciationStart ?? firstOfNextMonth(input.acquisitionDate);
    if (start.slice(8) !== '01') throw new BadRequestException('Amortizimi fillon në ditën e parë të muajit');
    if (monthIndex(start) < monthIndex(input.acquisitionDate)) throw new BadRequestException('Amortizimi nuk fillon para muajit të blerjes');
    const cost = new Decimal(input.cost);
    if (new Decimal(input.salvage).plus(input.openingAccumulated).gt(cost)) {
      throw new BadRequestException('Vlera e mbetur dhe amortizimi i sjellë bashkë nuk e kalojnë koston');
    }
    const category = TAX_CATEGORIES.find((c) => c.key === input.taxCategory)!;
    return {
      name: input.name, accountId: input.accountId, acquisitionDate: input.acquisitionDate, cost: cost.toFixed(2),
      salvage: new Decimal(input.salvage).toFixed(2), lifeMonths: input.lifeMonths, depreciationStart: start,
      openingAccumulated: new Decimal(input.openingAccumulated).toFixed(2), taxCategory: input.taxCategory,
      taxRate: new Decimal(input.taxRate ?? category.rate).toFixed(2), notes: input.notes ?? null,
    };
  }

  private async checkAccount(tx: Tx, accountId: string) {
    const [a] = await tx.select({ type: accounts.type, code: accounts.code, isPostable: accounts.isPostable, isActive: accounts.isActive })
      .from(accounts).where(eq(accounts.id, accountId));
    if (!a || a.type !== 'asset' || a.code === ASSET_ACCOUNTS.accumulated || !a.isPostable || !a.isActive) {
      throw new BadRequestException('Zgjidh një llogari aktive aktivi për asetin (p.sh. 1600), jo amortizimin e akumuluar');
    }
  }

  private async loadAsset(tx: Tx, id: string) {
    const [a] = await tx.select().from(fixedAssets).where(eq(fixedAssets.id, id));
    if (!a) throw new NotFoundException('Aseti nuk u gjet');
    return a;
  }

  /** Amortizimi i postuar në regjistër (pa amortizimet e anuluara) dhe muaji i fundit, për çdo aset. */
  private async postedByAsset(tx: Tx, assetId?: string) {
    const rows = await tx.execute<{ assetId: string; posted: string; last: string }>(sql`
      select l.asset_id as "assetId", sum(l.amount)::text as posted, max(l.to_month)::text as last
        from depreciation_lines l left join depreciation_runs r on r.id = l.run_id
       where (l.run_id is null or r.status = 'posted') and (${assetId ?? null}::uuid is null or l.asset_id = ${assetId ?? null}::uuid)
       group by l.asset_id`);
    return new Map<string, Posted>(rows.rows.map((r) => [r.assetId, { posted: new Decimal(r.posted), lastMonth: monthIndex(r.last) }]));
  }

  private view(a: AssetRow, p: Posted | undefined, account?: { code: string; name: string }) {
    const posted = p?.posted ?? new Decimal(0);
    const accumulated = posted.plus(a.openingAccumulated);
    const rest = depreciable(a).minus(posted);
    const monthly = depreciable(a).div(a.lifeMonths).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const endMonth = monthStart(monthIndex(a.depreciationStart) + a.lifeMonths - 1);
    return {
      ...a, label: assetNo(a.number), account,
      posted: posted.toFixed(2), accumulated: accumulated.toFixed(2), bookValue: new Decimal(a.cost).minus(accumulated).toFixed(2),
      remaining: rest.toFixed(2), monthly: monthly.toFixed(2), depreciatedThrough: p?.lastMonth != null ? monthStart(p.lastMonth) : null,
      endMonth, fullyDepreciated: rest.lte(0),
    };
  }

  /** Regjistri kundrejt librit: kosto e aseteve aktive = saldo e llogarive 16xx, i akumuluari = saldo kreditore e 1690. */
  private async ledgerCheck(tx: Tx, active: ReturnType<AssetsService['view']>[]) {
    const balances = await tx.execute<{ id: string; code: string; name: string; balance: string }>(sql`
      select a.id, a.code, a.name, coalesce(sum(l.debit - l.credit), 0)::text as balance
        from accounts a
        left join journal_lines l on l.account_id = a.id
             and exists (select 1 from journal_entries e where e.id = l.entry_id and e.status = 'posted')
       where a.code = ${ASSET_ACCOUNTS.accumulated}
          or a.id in (select account_id from fixed_assets)
          or (a.code like '16%' and a.is_postable)
       group by a.id, a.code, a.name order by a.code`);
    const rows = balances.rows.map((b) => {
      const isAcc = b.code === ASSET_ACCOUNTS.accumulated;
      const register = active
        .filter((x) => (isAcc ? true : x.accountId === b.id))
        .reduce((t, x) => t.plus(isAcc ? x.accumulated : x.cost), new Decimal(0));
      const ledger = isAcc ? new Decimal(b.balance).neg() : new Decimal(b.balance);
      return { code: b.code, name: b.name, ledger: ledger.toFixed(2), register: register.toFixed(2), difference: ledger.minus(register).toFixed(2) };
    }).filter((r) => r.ledger !== '0.00' || r.register !== '0.00');
    return { ok: rows.every((r) => r.difference === '0.00'), accounts: rows };
  }

  private async nextRunMonth(tx: Tx) {
    const [last] = await tx.select({ year: depreciationRuns.year, month: depreciationRuns.month }).from(depreciationRuns)
      .where(eq(depreciationRuns.status, 'posted')).orderBy(desc(depreciationRuns.year), desc(depreciationRuns.month)).limit(1);
    return last ? { year: last.month === 12 ? last.year + 1 : last.year, month: (last.month % 12) + 1, after: last } : null;
  }

  /** Amortizimi i të gjitha aseteve aktive deri në fund të muajit, me kapjen e muajve të papostuar. */
  private async compute(tx: Tx, year: number, month: number) {
    const idx = year * 12 + month - 1;
    const [last] = await tx.select({ year: depreciationRuns.year, month: depreciationRuns.month }).from(depreciationRuns)
      .where(eq(depreciationRuns.status, 'posted')).orderBy(desc(depreciationRuns.year), desc(depreciationRuns.month)).limit(1);
    let blocked: string | null = null;
    if (last && last.year * 12 + last.month - 1 >= idx) {
      blocked = `Amortizimi është postuar tashmë deri në ${period(last.year, last.month)}; anuloje për ta rillogaritur`;
    }
    const assets = await tx.select().from(fixedAssets).where(eq(fixedAssets.status, 'active')).orderBy(asc(fixedAssets.number));
    const posted = await this.postedByAsset(tx);
    const lines = assets.flatMap((a) => {
      const p = posted.get(a.id);
      const due = dueThrough(a as AssetTerms, idx, p?.posted ?? new Decimal(0), p?.lastMonth ?? null);
      return due ? [{ assetId: a.id, label: assetNo(a.number), name: a.name, fromMonth: due.fromMonth, toMonth: due.toMonth, amount: due.amount.toFixed(2) }] : [];
    });
    const total = lines.reduce((t, l) => t.plus(l.amount), new Decimal(0)).toFixed(2);
    return { year, month, entryDate: monthEndOf(idx), blocked, lines, total };
  }

  private async loadRun(tx: Tx, id: string) {
    const [run] = await tx.select().from(depreciationRuns).where(eq(depreciationRuns.id, id));
    if (!run) throw new NotFoundException('Amortizimi nuk u gjet');
    const lines = await tx.select({ l: depreciationLines, number: fixedAssets.number, name: fixedAssets.name })
      .from(depreciationLines).innerJoin(fixedAssets, eq(fixedAssets.id, depreciationLines.assetId))
      .where(eq(depreciationLines.runId, id)).orderBy(asc(fixedAssets.number));
    const entries = await tx.select({ id: journalEntries.id, number: journalEntries.number }).from(journalEntries)
      .where(inArray(journalEntries.id, [run.journalEntryId, ...(run.reversalEntryId ? [run.reversalEntryId] : [])]));
    const num = new Map(entries.map((e) => [e.id, e.number]));
    return {
      ...run, entryNumber: num.get(run.journalEntryId) ?? null, reversalNumber: run.reversalEntryId ? num.get(run.reversalEntryId) ?? null : null,
      lines: lines.map(({ l, number, name }) => ({ assetId: l.assetId, label: assetNo(number), name, fromMonth: l.fromMonth, toMonth: l.toMonth, amount: l.amount })),
    };
  }

  private async assetAccounts(tx: Tx) {
    const codes = Object.values(ASSET_ACCOUNTS);
    const rows = await tx.select({ id: accounts.id, code: accounts.code, isPostable: accounts.isPostable, isActive: accounts.isActive })
      .from(accounts).where(inArray(accounts.code, codes));
    const by = new Map(rows.filter((r) => r.isPostable && r.isActive).map((r) => [r.code, r.id]));
    const missing = codes.filter((c) => !by.has(c));
    if (missing.length) throw new BadRequestException(`Mungojnë llogaritë e amortizimit në planin kontabël: ${missing.join(', ')}`);
    return Object.fromEntries(Object.entries(ASSET_ACCOUNTS).map(([k, code]) => [k, by.get(code)!])) as Record<keyof typeof ASSET_ACCOUNTS, string>;
  }
}
