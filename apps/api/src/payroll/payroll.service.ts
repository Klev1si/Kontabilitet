import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, employees, payrollLines, payrollRuns } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { PENSION_MAX_RATE, PENSION_MIN_RATE, calculatePayslip, grossFromNet, rulesFor } from './payroll-math';

/** Llogaritë e pagave në planin kontabël. */
export const PAYROLL_ACCOUNTS = {
  wages: '5200',
  employerPension: '5210',
  netPayable: '2300',
  taxPayable: '2310',
  pensionPayable: '2320',
} as const;

const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
export const monthName = (m: number) => MONTHS[m - 1];

const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër jo-negativ me deri në 2 decimale');
const rate = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v) && Number(v) >= PENSION_MIN_RATE && Number(v) <= PENSION_MAX_RATE,
    `Norma e pensionit duhet të jetë nga ${PENSION_MIN_RATE}% deri në ${PENSION_MAX_RATE}%`);
const employmentTypeSchema = z.enum(['primary', 'secondary']);

export const EmployeeSchema = z.object({
  firstName: z.string().trim().min(1, 'Shkruaj emrin').max(100),
  lastName: z.string().trim().min(1, 'Shkruaj mbiemrin').max(100),
  personalNo: z.string().trim().regex(/^\d{10}$/, 'Numri personal ka 10 shifra'),
  position: z.string().trim().max(100).optional(),
  startDate: z.iso.date(),
  endDate: z.iso.date().nullable().optional(),
  employmentType: employmentTypeSchema.default('primary'),
  grossSalary: amount,
  employeePensionRate: rate.default('5'),
  employerPensionRate: rate.default('5'),
  iban: z.string().trim().max(34).optional(),
  isActive: z.boolean().default(true),
});
export type EmployeeInput = z.infer<typeof EmployeeSchema>;
export const EmployeeUpdateSchema = EmployeeSchema.partial();

export const CalculateSchema = z.object({
  year: z.coerce.number().int().min(2015).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  employmentType: employmentTypeSchema.default('primary'),
  employeePensionRate: rate.default('5'),
  employerPensionRate: rate.default('5'),
  gross: amount.optional(),
  net: amount.optional(),
}).refine((v) => (v.gross === undefined) !== (v.net === undefined), 'Jep ose pagën bruto ose pagën neto');

export const CreateRunSchema = z.object({
  year: z.number().int().min(2015).max(2100),
  month: z.number().int().min(1).max(12),
  postingDate: z.iso.date().optional(),
  notes: z.string().trim().max(500).optional(),
});
export const UpdateRunSchema = z.object({
  postingDate: z.iso.date().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z.array(z.object({ employeeId: z.uuid(), gross: amount })).max(2000).optional(),
});
export const PayRunSchema = z.object({
  what: z.enum(['net', 'taxes']),
  date: z.iso.date(),
  moneyAccountId: z.uuid(),
});
export const CancelRunSchema = z.object({
  reason: z.string().trim().min(3, 'Shkruaj arsyen e anulimit').max(500),
  date: z.iso.date().optional(),
});
export const RunListQuery = z.object({ year: z.coerce.number().int().optional() });
export const BookQuery = z.object({ year: z.coerce.number().int().min(2015).max(2100) });

const lastDay = (year: number, month: number) => {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
};
const firstDay = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}-01`;

@Injectable()
export class PayrollService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Punonjësit ----------

  listEmployees(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(employees).orderBy(desc(employees.isActive), asc(employees.lastName), asc(employees.firstName)),
    );
  }

  getEmployee(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadEmployee(tx, id));
  }

  createEmployee(ctx: BusinessContext, input: EmployeeInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      await tx.insert(employees).values({ id, businessId: ctx.businessId, ...input, endDate: input.endDate ?? null });
      await this.ledger.audit(tx, ctx, 'create', 'employee', id, { ...input, iban: undefined });
      return this.loadEmployee(tx, id);
    });
  }

  updateEmployee(ctx: BusinessContext, id: string, input: z.infer<typeof EmployeeUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.loadEmployee(tx, id);
      if (Object.keys(input).length) await tx.update(employees).set(input).where(eq(employees.id, id));
      await this.ledger.audit(tx, ctx, 'update', 'employee', id, { ...input, iban: undefined });
      return this.loadEmployee(tx, id);
    });
  }

  deleteEmployee(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.loadEmployee(tx, id);
      await tx.delete(employees).where(eq(employees.id, id));
      await this.ledger.audit(tx, ctx, 'delete', 'employee', id);
    });
  }

  private async loadEmployee(tx: Tx, id: string) {
    const [e] = await tx.select().from(employees).where(eq(employees.id, id));
    if (!e) throw new NotFoundException('Punonjësi nuk u gjet');
    return e;
  }

  // ---------- Llogaritësi ----------

  /** Llogaritje e shpejtë bruto → neto ose neto → bruto, pa ruajtur asgjë. */
  calculate(input: z.infer<typeof CalculateSchema>) {
    const rules = rulesFor(input.year, input.month);
    const base = { employmentType: input.employmentType, employeePensionRate: input.employeePensionRate, employerPensionRate: input.employerPensionRate };
    const slip = input.gross !== undefined ? calculatePayslip({ ...base, gross: input.gross }, rules) : grossFromNet(input.net!, base, rules);
    return { ...slip, rules };
  }

  // ---------- Listat mujore ----------

  listRuns(ctx: BusinessContext, q: z.infer<typeof RunListQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({
          id: payrollRuns.id, year: payrollRuns.year, month: payrollRuns.month, status: payrollRuns.status, postingDate: payrollRuns.postingDate,
          gross: payrollRuns.gross, employeePension: payrollRuns.employeePension, employerPension: payrollRuns.employerPension,
          tax: payrollRuns.tax, net: payrollRuns.net,
          netPaid: sql<boolean>`${payrollRuns.netPaidEntryId} is not null`, taxesPaid: sql<boolean>`${payrollRuns.taxesPaidEntryId} is not null`,
          employeeCount: sql<number>`(select count(*)::int from payroll_lines l where l.run_id = "payroll_runs"."id")`,
        })
        .from(payrollRuns)
        .where(q.year ? eq(payrollRuns.year, q.year) : undefined)
        .orderBy(desc(payrollRuns.year), desc(payrollRuns.month), desc(payrollRuns.createdAt)),
    );
  }

  getRun(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadRun(tx, id));
  }

  /** Krijon draftin e muajit me të gjithë punonjësit aktivë që punojnë në atë muaj, me pagën e kontratës. */
  createRun(ctx: BusinessContext, input: z.infer<typeof CreateRunSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [dup] = await tx
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.year, input.year), eq(payrollRuns.month, input.month), ne(payrollRuns.status, 'cancelled')));
      if (dup) throw new BadRequestException(`Lista e pagave për ${monthName(input.month)} ${input.year} ekziston`);
      const staff = await tx
        .select()
        .from(employees)
        .where(and(
          eq(employees.isActive, true),
          lte(employees.startDate, lastDay(input.year, input.month)),
          or(isNull(employees.endDate), gte(employees.endDate, firstDay(input.year, input.month))),
        ))
        .orderBy(asc(employees.lastName), asc(employees.firstName));
      if (!staff.length) throw new BadRequestException('Nuk ka punonjës aktivë për këtë muaj');
      const id = randomUUID();
      await tx.insert(payrollRuns).values({
        id, businessId: ctx.businessId, year: input.year, month: input.month,
        postingDate: input.postingDate ?? lastDay(input.year, input.month), notes: input.notes, createdBy: ctx.userId,
      });
      await this.writeLines(tx, ctx, id, input.year, input.month, staff.map((e) => ({ employee: e, gross: e.grossSalary })));
      await this.ledger.audit(tx, ctx, 'create', 'payroll_run', id, input);
      return this.loadRun(tx, id);
    });
  }

  /** Ndryshon draftin: data, shënimi dhe pagat bruto (p.sh. muaj jo i plotë, shpërblime). Rreshtat që mungojnë hiqen. */
  updateRun(ctx: BusinessContext, id: string, input: z.infer<typeof UpdateRunSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      if (run.status !== 'draft') throw new BadRequestException('Vetëm drafti ndryshohet');
      if (input.postingDate !== undefined || input.notes !== undefined) {
        await tx.update(payrollRuns).set({ postingDate: input.postingDate, notes: input.notes }).where(eq(payrollRuns.id, id));
      }
      if (input.lines) {
        const ids = input.lines.map((l) => l.employeeId);
        if (new Set(ids).size !== ids.length) throw new BadRequestException('I njëjti punonjës është dy herë në listë');
        if (!ids.length) throw new BadRequestException('Lista e pagave duhet të ketë të paktën një punonjës');
        const staff = await tx.select().from(employees).where(inArray(employees.id, ids));
        if (staff.length !== ids.length) throw new BadRequestException('Një nga punonjësit nuk u gjet');
        const byId = new Map(staff.map((e) => [e.id, e]));
        await tx.delete(payrollLines).where(eq(payrollLines.runId, id));
        await this.writeLines(tx, ctx, id, run.year, run.month, input.lines.map((l) => ({ employee: byId.get(l.employeeId)!, gross: l.gross })));
      }
      await this.ledger.audit(tx, ctx, 'update', 'payroll_run', id, input);
      return this.loadRun(tx, id);
    });
  }

  deleteRun(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      if (run.status !== 'draft') throw new BadRequestException('Vetëm drafti fshihet; lista e postuar anulohet');
      await tx.delete(payrollRuns).where(eq(payrollRuns.id, id));
      await this.ledger.audit(tx, ctx, 'delete', 'payroll_run', id);
    });
  }

  /**
   * Postimi: Db 5200 Pagat (bruto) + Db 5210 Pensioni i punëdhënësit /
   * Kr 2300 Pagat neto + Kr 2310 Tatimi në paga + Kr 2320 Kontributet pensionale (punonjësi + punëdhënësi).
   */
  postRun(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      if (run.status !== 'draft') throw new BadRequestException('Lista e pagave është postuar tashmë');
      if (!run.lines.length) throw new BadRequestException('Lista e pagave nuk ka punonjës');
      const acc = await this.accountIds(tx);
      const pensions = new Decimal(run.employeePension).plus(run.employerPension).toFixed(2);
      const label = `Pagat ${monthName(run.month)} ${run.year}`;
      const lines = [
        { accountId: acc.wages, debit: run.gross, credit: '0', memo: 'Pagat bruto' },
        { accountId: acc.employerPension, debit: run.employerPension, credit: '0', memo: 'Pensioni i punëdhënësit' },
        { accountId: acc.netPayable, debit: '0', credit: run.net, memo: 'Pagat neto' },
        { accountId: acc.taxPayable, debit: '0', credit: run.tax, memo: 'Tatimi në paga' },
        { accountId: acc.pensionPayable, debit: '0', credit: pensions, memo: 'Kontributet pensionale' },
      ].filter((l) => !new Decimal(l.debit).isZero() || !new Decimal(l.credit).isZero());
      const entryId = await this.ledger.insertDraftInTx(tx, ctx, { date: run.postingDate, description: label, source: 'payroll', lines });
      await this.ledger.postInTx(tx, ctx, entryId);
      await tx.update(payrollRuns).set({ status: 'posted', journalEntryId: entryId }).where(eq(payrollRuns.id, id));
      await this.ledger.audit(tx, ctx, 'post', 'payroll_run', id);
      return this.loadRun(tx, id);
    });
  }

  /** Pagesa e neto-s te punonjësit (Db 2300) ose e tatimit dhe kontributeve te ATK-ja (Db 2310, Db 2320), nga arka/banka. */
  payRun(ctx: BusinessContext, id: string, input: z.infer<typeof PayRunSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      if (run.status !== 'posted') throw new BadRequestException('Paguhet vetëm lista e postuar e pagave');
      if (input.what === 'net' && run.netPaidEntryId) throw new BadRequestException('Pagat neto janë paguar tashmë');
      if (input.what === 'taxes' && run.taxesPaidEntryId) throw new BadRequestException('Tatimi dhe kontributet janë paguar tashmë');
      const [money] = await tx.select().from(accounts).where(eq(accounts.id, input.moneyAccountId));
      if (!money || money.type !== 'asset' || !money.isPostable || !money.isActive) {
        throw new BadRequestException('Zgjidh arkën ose bankën (llogari aktive aseti)');
      }
      const acc = await this.accountIds(tx);
      const period = `${monthName(run.month)} ${run.year}`;
      const pensions = new Decimal(run.employeePension).plus(run.employerPension).toFixed(2);
      const debits = input.what === 'net'
        ? [{ accountId: acc.netPayable, amount: run.net, memo: 'Pagat neto' }]
        : [
            { accountId: acc.taxPayable, amount: run.tax, memo: 'Tatimi në paga' },
            { accountId: acc.pensionPayable, amount: pensions, memo: 'Kontributet pensionale' },
          ];
      const nonZero = debits.filter((d) => !new Decimal(d.amount).isZero());
      const total = nonZero.reduce((s, d) => s.plus(d.amount), new Decimal(0));
      if (total.isZero()) throw new BadRequestException('Nuk ka asgjë për të paguar');
      const entryId = await this.ledger.insertDraftInTx(tx, ctx, {
        date: input.date,
        description: input.what === 'net' ? `Pagesa e pagave neto ${period}` : `Pagesa e tatimit në paga dhe kontributeve ${period} (WM/CM)`,
        source: 'payroll',
        lines: [
          ...nonZero.map((d) => ({ accountId: d.accountId, debit: d.amount, credit: '0', memo: d.memo })),
          { accountId: input.moneyAccountId, debit: '0', credit: total.toFixed(2) },
        ],
      });
      await this.ledger.postInTx(tx, ctx, entryId);
      await tx.update(payrollRuns)
        .set(input.what === 'net' ? { netPaidEntryId: entryId } : { taxesPaidEntryId: entryId })
        .where(eq(payrollRuns.id, id));
      await this.ledger.audit(tx, ctx, 'pay', 'payroll_run', id, input);
      return this.loadRun(tx, id);
    });
  }

  /** Anulimi stornon regjistrimin e pagave dhe pagesat e regjistruara. */
  cancelRun(ctx: BusinessContext, id: string, input: z.infer<typeof CancelRunSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      if (run.status !== 'posted') throw new BadRequestException('Anulohet vetëm lista e postuar');
      for (const e of [run.netPaidEntryId, run.taxesPaidEntryId]) {
        if (e) await this.ledger.insertReversal(tx, ctx, e, input.date, 'payroll');
      }
      await this.ledger.insertReversal(tx, ctx, run.journalEntryId!, input.date ?? run.postingDate, 'payroll');
      await tx.update(payrollRuns).set({ status: 'cancelled', cancelReason: input.reason }).where(eq(payrollRuns.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'payroll_run', id, input);
      return this.loadRun(tx, id);
    });
  }

  // ---------- Libri i pagave ----------

  /** Libri vjetor: për çdo punonjës, muajt e postuar me bruto, pension, tatim dhe neto. */
  book(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadBook(tx, year));
  }

  private async loadBook(tx: Tx, year: number) {
    const rows = await tx
      .select({ l: payrollLines, month: payrollRuns.month })
      .from(payrollLines)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollLines.runId))
      .where(and(eq(payrollRuns.year, year), eq(payrollRuns.status, 'posted')))
      .orderBy(asc(payrollLines.fullName), asc(payrollRuns.month));
    type Sum = { gross: Decimal; employeePension: Decimal; employerPension: Decimal; taxable: Decimal; tax: Decimal; net: Decimal };
    const zero = (): Sum => ({ gross: new Decimal(0), employeePension: new Decimal(0), employerPension: new Decimal(0), taxable: new Decimal(0), tax: new Decimal(0), net: new Decimal(0) });
    const add = (s: Sum, l: typeof payrollLines.$inferSelect) => {
      s.gross = s.gross.plus(l.gross); s.employeePension = s.employeePension.plus(l.employeePension);
      s.employerPension = s.employerPension.plus(l.employerPension); s.taxable = s.taxable.plus(l.taxable);
      s.tax = s.tax.plus(l.tax); s.net = s.net.plus(l.net);
    };
    const fmt = (s: Sum) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.toFixed(2)])) as Record<keyof Sum, string>;
    const byEmp = new Map<string, { employeeId: string; fullName: string; personalNo: string; months: Record<number, string>; sum: Sum }>();
    const byMonth = new Map<number, Sum>();
    const total = zero();
    for (const { l, month } of rows) {
      let e = byEmp.get(l.employeeId);
      if (!e) byEmp.set(l.employeeId, (e = { employeeId: l.employeeId, fullName: l.fullName, personalNo: l.personalNo, months: {}, sum: zero() }));
      e.months[month] = new Decimal(e.months[month] ?? 0).plus(l.gross).toFixed(2);
      add(e.sum, l);
      if (!byMonth.has(month)) byMonth.set(month, zero());
      add(byMonth.get(month)!, l);
      add(total, l);
    }
    return {
      year,
      employees: [...byEmp.values()].map((e) => ({ ...e, sum: fmt(e.sum) })),
      months: [...byMonth.entries()].sort((a, b) => a[0] - b[0]).map(([month, s]) => ({ month, ...fmt(s) })),
      total: fmt(total),
    };
  }

  /** Excel i listës mujore: rreshtat për punonjës dhe përmbledhja për deklaratën WM/CM. */
  async runXlsx(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const run = await this.loadRun(tx, id);
      const [biz] = await tx.select({ name: businesses.name, nui: businesses.nui }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(`Pagat ${String(run.month).padStart(2, '0')}-${run.year}`);
      ws.addRow([`Lista e pagave: ${monthName(run.month)} ${run.year}`]).font = { bold: true, size: 13 };
      ws.addRow([`${biz.name}${biz.nui ? ` · NUI ${biz.nui}` : ''}`]);
      ws.addRow([`Statusi: ${run.status === 'posted' ? 'e postuar' : run.status === 'draft' ? 'draft' : 'e anuluar'} · Data e regjistrimit: ${run.postingDate}`]);
      ws.addRow([]);
      const header = ws.addRow(['Nr.', 'Numri personal', 'Emri dhe mbiemri', 'Punëdhënësi', 'Paga bruto', 'Pensioni punonjësi %', 'Pensioni punonjësi', 'Pensioni punëdhënësi %', 'Pensioni punëdhënësi', 'Paga e tatueshme', 'Tatimi në paga', 'Paga neto']);
      header.font = { bold: true };
      const n = (v: string) => Number(v);
      run.lines.forEach((l, i) => {
        ws.addRow([i + 1, l.personalNo, l.fullName, l.employmentType === 'primary' ? 'Kryesor' : 'Dytësor', n(l.gross), n(l.employeePensionRate), n(l.employeePension), n(l.employerPensionRate), n(l.employerPension), n(l.taxable), n(l.tax), n(l.net)]);
      });
      const t = ws.addRow(['', '', 'Totali', '', n(run.gross), '', n(run.employeePension), '', n(run.employerPension), new Decimal(run.gross).minus(run.employeePension).toNumber(), n(run.tax), n(run.net)]);
      t.font = { bold: true };
      ws.addRow([]);
      ws.addRow(['Për deklaratën mujore WM/CM (afati: 15 i muajit pasues)']).font = { bold: true };
      const pensions = new Decimal(run.employeePension).plus(run.employerPension);
      for (const [k, v] of [
        ['Numri i punonjësve', run.lines.length],
        ['Pagat bruto', n(run.gross)],
        ['Tatimi i mbajtur në paga', n(run.tax)],
        ['Kontributet pensionale (punonjësi + punëdhënësi)', pensions.toNumber()],
        ['Gjithsej për pagesë te ATK-ja', pensions.plus(run.tax).toNumber()],
      ] as const) ws.addRow(['', '', k, '', v]);
      for (const c of [5, 7, 9, 10, 11, 12]) ws.getColumn(c).numFmt = '#,##0.00';
      ws.getColumn(2).width = 15; ws.getColumn(3).width = 34;
      for (const c of [4, 5, 6, 7, 8, 9, 10, 11, 12]) ws.getColumn(c).width = 14;
      return { fileName: `pagat-${run.year}-${String(run.month).padStart(2, '0')}.xlsx`, data: Buffer.from(await wb.xlsx.writeBuffer()) };
    });
  }

  /** Excel i librit vjetor të pagave. */
  async bookXlsx(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const book = await this.loadBook(tx, year);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(`Libri i pagave ${year}`);
      ws.addRow([`Libri i pagave ${year} (paga bruto sipas muajve)`]).font = { bold: true, size: 13 };
      ws.addRow([]);
      ws.addRow(['Numri personal', 'Emri dhe mbiemri', ...MONTHS, 'Bruto', 'Pensioni punonjësi', 'Pensioni punëdhënësi', 'Tatimi', 'Neto']).font = { bold: true };
      for (const e of book.employees) {
        ws.addRow([e.personalNo, e.fullName, ...MONTHS.map((_, i) => (e.months[i + 1] ? Number(e.months[i + 1]) : null)),
          Number(e.sum.gross), Number(e.sum.employeePension), Number(e.sum.employerPension), Number(e.sum.tax), Number(e.sum.net)]);
      }
      const byMonth = new Map(book.months.map((m) => [m.month, m]));
      ws.addRow(['', 'Totali', ...MONTHS.map((_, i) => (byMonth.get(i + 1) ? Number(byMonth.get(i + 1)!.gross) : null)),
        Number(book.total.gross), Number(book.total.employeePension), Number(book.total.employerPension), Number(book.total.tax), Number(book.total.net)]).font = { bold: true };
      for (let c = 3; c <= 19; c++) { ws.getColumn(c).numFmt = '#,##0.00'; ws.getColumn(c).width = 12; }
      ws.getColumn(1).width = 15; ws.getColumn(2).width = 30;
      return { fileName: `libri-i-pagave-${year}.xlsx`, data: Buffer.from(await wb.xlsx.writeBuffer()) };
    });
  }

  // ---------- Ndihmëse ----------

  private async writeLines(
    tx: Tx, ctx: BusinessContext, runId: string, year: number, month: number,
    items: { employee: typeof employees.$inferSelect; gross: string }[],
  ) {
    const rules = rulesFor(year, month);
    const totals = { gross: new Decimal(0), employeePension: new Decimal(0), employerPension: new Decimal(0), tax: new Decimal(0), net: new Decimal(0) };
    for (const { employee: e, gross } of items) {
      const p = calculatePayslip({ gross, employmentType: e.employmentType, employeePensionRate: e.employeePensionRate, employerPensionRate: e.employerPensionRate }, rules);
      await tx.insert(payrollLines).values({
        businessId: ctx.businessId, runId, employeeId: e.id, fullName: `${e.firstName} ${e.lastName}`, personalNo: e.personalNo,
        employmentType: e.employmentType, gross: p.gross, employeePensionRate: e.employeePensionRate, employerPensionRate: e.employerPensionRate,
        employeePension: p.employeePension, employerPension: p.employerPension, taxable: p.taxable, tax: p.tax, net: p.net,
      });
      totals.gross = totals.gross.plus(p.gross); totals.employeePension = totals.employeePension.plus(p.employeePension);
      totals.employerPension = totals.employerPension.plus(p.employerPension); totals.tax = totals.tax.plus(p.tax); totals.net = totals.net.plus(p.net);
    }
    await tx.update(payrollRuns).set({
      gross: totals.gross.toFixed(2), employeePension: totals.employeePension.toFixed(2), employerPension: totals.employerPension.toFixed(2),
      tax: totals.tax.toFixed(2), net: totals.net.toFixed(2),
    }).where(eq(payrollRuns.id, runId));
  }

  private async accountIds(tx: Tx) {
    const codes = Object.values(PAYROLL_ACCOUNTS);
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts)
      .where(and(inArray(accounts.code, codes), eq(accounts.isActive, true), eq(accounts.isPostable, true)));
    const byCode = new Map(rows.map((r) => [r.code, r.id]));
    const missing = codes.filter((c) => !byCode.has(c));
    if (missing.length) throw new BadRequestException(`Mungojnë llogaritë ${missing.join(', ')} në planin kontabël`);
    return Object.fromEntries(Object.entries(PAYROLL_ACCOUNTS).map(([k, c]) => [k, byCode.get(c)!])) as Record<keyof typeof PAYROLL_ACCOUNTS, string>;
  }

  private async loadRun(tx: Tx, id: string) {
    const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id));
    if (!run) throw new NotFoundException('Lista e pagave nuk u gjet');
    const lines = await tx.select().from(payrollLines).where(eq(payrollLines.runId, id)).orderBy(asc(payrollLines.fullName));
    const pensions = new Decimal(run.employeePension).plus(run.employerPension);
    return {
      ...run,
      monthName: monthName(run.month),
      employerCost: new Decimal(run.gross).plus(run.employerPension).toFixed(2),
      dueToAtk: pensions.plus(run.tax).toFixed(2),
      rules: rulesFor(run.year, run.month),
      lines,
    };
  }
}
