import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import Decimal from 'decimal.js';
import { sql, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, employees, payrollLines, payrollRuns } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { createHash } from 'node:crypto';
import { lockHr, monthly, transfers, type Detail } from './hr-pay';
import { dueDate, monthEnd, ruleFor } from './payroll-rules';

const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër me deri në 2 decimale');
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const EmployeeSchema = z.object({
  firstName: z.string().trim().min(1, 'Shëno emrin').max(80),
  lastName: z.string().trim().min(1, 'Shëno mbiemrin').max(80),
  personalNo: z.string().trim().regex(/^\d{10}$/, 'Numri personal ka 10 shifra'),
  position: optionalText(120),
  startDate: z.iso.date(),
  endDate: z.iso.date().nullish().transform((v) => v ?? null),
  primaryEmployer: z.boolean().default(true),
  grossSalary: money,
  iban: z.string().trim().transform((v) => v.replaceAll(' ', '').toUpperCase()).nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v), 'IBAN i pavlefshëm'),
});
export const EmployeeUpdateSchema = EmployeeSchema.partial();

export const RunSchema = z.object({
  year: z.coerce.number().int().min(2019).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  review: z.string().length(64).optional(),
  payDate: z.iso.date().optional(),
  lines: z.array(z.object({ employeeId: z.uuid(), gross: money })).min(1, 'Zgjidh të paktën një punonjës').max(1000),
});
export type RunInput = z.infer<typeof RunSchema>;

const PAYROLL_ACCOUNTS = { salaries: '5200', employerPension: '5210', netPayable: '2300', taxPayable: '2310', pensionPayable: '2320' } as const;

@Injectable()
export class PayrollService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Punonjësit ----------

  listEmployees(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(employees).orderBy(asc(employees.lastName), asc(employees.firstName)));
  }

  createEmployee(ctx: BusinessContext, input: z.infer<typeof EmployeeSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.assertUniquePersonalNo(tx, input.personalNo);
      const [e] = await tx.insert(employees).values({ businessId: ctx.businessId, ...input }).returning();
      await this.ledger.audit(tx, ctx, 'create', 'employee', e.id, { ...input, iban: undefined });
      return e;
    });
  }

  updateEmployee(ctx: BusinessContext, id: string, input: z.infer<typeof EmployeeUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await lockHr(tx);
      const [cur] = await tx.select().from(employees).where(eq(employees.id, id));
      if (!cur) throw new NotFoundException('Punonjësi nuk u gjet');
      if (input.personalNo && input.personalNo !== cur.personalNo) await this.assertUniquePersonalNo(tx, input.personalNo);
      const [e] = await tx.update(employees).set(input).where(eq(employees.id, id)).returning();
      await this.ledger.audit(tx, ctx, 'update', 'employee', id, { ...input, iban: undefined });
      return e;
    });
  }

  deleteEmployee(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await lockHr(tx);
      const history = await tx.execute(sql`select 1 from hr_contracts where employee_id=${id}
        union all select 1 from hr_time where employee_id=${id}
        union all select 1 from hr_leave where employee_id=${id}
        union all select 1 from hr_adjustments where employee_id=${id} limit 1`);
      if (history.rowCount) throw new BadRequestException('Punonjësi ka evidencë në Personel. Shëno datën e largimit');
      const [paid] = await tx.select({ id: payrollLines.id }).from(payrollLines).where(eq(payrollLines.employeeId, id)).limit(1);
      if (paid) throw new BadRequestException('Punonjësi me paga nuk fshihet; shëno datën e largimit');
      const r = await tx.delete(employees).where(eq(employees.id, id)).returning({ id: employees.id });
      if (!r.length) throw new NotFoundException('Punonjësi nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete', 'employee', id);
    });
  }

  private async assertUniquePersonalNo(tx: Tx, personalNo: string) {
    const [dup] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.personalNo, personalNo));
    if (dup) throw new BadRequestException(`Punonjësi me numër personal ${personalNo} ekziston`);
  }

  // ---------- Listëpagesat ----------

  /** Llogaritja pa ruajtur: rreshtat, totalet, rregulli i zbatuar dhe afati. */
  preview(ctx: BusinessContext, input: RunInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.compute(tx, input));
  }

  private async compute(tx: Tx, input: RunInput) {
    const from = `${input.year}-${String(input.month).padStart(2, '0')}-01`;
    const to = monthEnd(input.year, input.month);
    const payDate = input.payDate ?? to;
    if (payDate < from) throw new BadRequestException('Data e pagesës nuk mund të jetë para muajit të pagës');
    const ids = input.lines.map((l) => l.employeeId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Një punonjës është zgjedhur dy herë');
    const emps = await tx.select().from(employees).where(inArray(employees.id, ids));
    const byId = new Map(emps.map((e) => [e.id, e]));
    const rule = ruleFor(payDate);

    const calculate = await monthly(tx, from);
    const lines = input.lines.map((l, i) => {
      const e = byId.get(l.employeeId);
      if (!e) throw new BadRequestException(`Rreshti ${i + 1}: punonjësi nuk u gjet`);
      const name = `${e.firstName} ${e.lastName}`;
      if (e.startDate > to || (e.endDate && e.endDate < from)) {
        throw new BadRequestException(`${name} nuk ka qenë në punë në ${String(input.month).padStart(2, '0')}/${input.year}`);
      }
      if (new Decimal(l.gross).lte(0)) throw new BadRequestException(`${name}: paga bruto duhet të jetë pozitive`);
      return { employeeId: e.id, employeeName: name, personalNo: e.personalNo, primaryEmployer: e.primaryEmployer, ...calculate(e, l.gross, rule) };
    });
    const sum = (k: 'gross' | 'pensionEmployee' | 'pensionEmployer' | 'tax' | 'net' | 'taxable') =>
      lines.reduce((s, l) => s.plus(l[k]), new Decimal(0)).toFixed(2);
    const totals = { gross: sum('gross'), pensionEmployee: sum('pensionEmployee'), pensionEmployer: sum('pensionEmployer'), taxable: sum('taxable'), tax: sum('tax'), net: sum('net') };
    return {
      year: input.year, month: input.month, payDate, entryDate: to, rulesFrom: rule.validFrom, due: dueDate(input.year, input.month, rule),
      lines, totals, review: createHash('sha256').update(JSON.stringify([from,payDate,lines])).digest('hex'),
      /** Detyrimet ndaj ATK-së dhe Trustit për këtë muaj */
      payable: { tax: totals.tax, pension: new Decimal(totals.pensionEmployee).plus(totals.pensionEmployer).toFixed(2), net: transfers(lines) },
      employerCost: new Decimal(totals.gross).plus(totals.pensionEmployer).toFixed(2),
    };
  }

  /** Krijon dhe poston listëpagesën: Dr 5200 bruto, 5210 pensioni i punëdhënësit; Cr 2300 neto, 2310 tatimi, 2320 pensionet. */
  createRun(ctx: BusinessContext, input: RunInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await lockHr(tx);
      const c = await this.compute(tx, input);
      if ((input.review || c.lines.some(({hrDetail:h})=>h.changes.length || h.employeeExtra || h.employerExtra)) && input.review !== c.review)
        throw new BadRequestException('Rishiko parapamjen e përditësuar para postimit');
      const [dup] = await tx.select({ id: payrollRuns.id }).from(payrollRuns)
        .where(and(eq(payrollRuns.year, input.year), eq(payrollRuns.month, input.month), eq(payrollRuns.status, 'posted')));
      if (dup) throw new BadRequestException(`Pagat për ${String(input.month).padStart(2, '0')}/${input.year} janë llogaritur tashmë; anuloje listëpagesën për ta rillogaritur`);

      const pending=await tx.execute(sql`select 1 from hr_adjustments where not voided
        and period=make_date(${input.year},${input.month},1)
        and employee_id not in (${sql.join(c.lines.map(l=>sql`${l.employeeId}::uuid`),sql`,`)}) limit 1`);
      if(pending.rowCount) throw new BadRequestException('Ka shtesa ose ndalesa për punonjës jashtë listës. Kontrollo Personelin');
      const acc = await this.payrollAccounts(tx);
      const t = c.totals;
      const pension = new Decimal(t.pensionEmployee).plus(t.pensionEmployer).toFixed(2);
      const period = `${String(input.month).padStart(2, '0')}/${input.year}`;
      const lines = [
        { accountId: acc.salaries, debit: t.gross, credit: '0', memo: 'Pagat bruto' },
        { accountId: acc.employerPension, debit: t.pensionEmployer, credit: '0', memo: 'Kontributi i punëdhënësit' },
        { accountId: acc.netPayable, debit: '0', credit: t.net, memo: 'Pagat neto për t’u paguar' },
        { accountId: acc.taxPayable, debit: '0', credit: t.tax, memo: 'Tatimi në paga i mbajtur' },
        { accountId: acc.pensionPayable, debit: '0', credit: pension, memo: 'Kontributet pensionale' },
      ].filter((l) => !new Decimal(l.debit).isZero() || !new Decimal(l.credit).isZero());
      for (const kind of ['advance','deduction']) {
        const amount = c.lines.flatMap(l=>l.hrDetail.changes).filter(r=>r.kind===kind)
          .reduce((n,r)=>n.plus(r.amount),new Decimal(0)).toFixed(2);
        if (amount==='0.00') continue;
        const advance = kind==='advance';
        const code = advance?'1500':'2340';
        const memo = advance?'Avanset e paguara':'Ndalesat nga paga';
        if (!advance) await tx.insert(accounts).values({businessId:ctx.businessId,code,name:memo,type:'liability',parentCode:'2'}).onConflictDoNothing();
        const [a] = await tx.select().from(accounts).where(eq(accounts.code,code));
        if (!a?.isActive || !a.isPostable || a.type!==(advance?'asset':'liability') || (!advance && a.name!==memo))
          throw new BadRequestException('Kontrollo llogarinë '+code+' për '+memo);
        lines.push({accountId:acc.netPayable,debit:amount,credit:'0',memo},{accountId:a.id,debit:'0',credit:amount,memo});
      }
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: c.entryDate, description: `Pagat për ${period} (${c.lines.length} punonjës)`, source: 'payroll', post: true, lines,
      });
      const [run] = await tx.insert(payrollRuns).values({
        businessId: ctx.businessId, year: input.year, month: input.month, payDate: c.payDate, rulesFrom: c.rulesFrom,
        employeeCount: c.lines.length, gross: t.gross, pensionEmployee: t.pensionEmployee, pensionEmployer: t.pensionEmployer,
        tax: t.tax, net: t.net, journalEntryId: entryId, createdBy: ctx.userId,
      }).returning({ id: payrollRuns.id });
      await tx.insert(payrollLines).values(c.lines.map((l, i) => ({
        businessId: ctx.businessId, runId: run.id, lineNo: i + 1, employeeId: l.employeeId, employeeName: l.employeeName,
        personalNo: l.personalNo, primaryEmployer: l.primaryEmployer, gross: l.gross, pensionEmployee: l.pensionEmployee,
        pensionEmployer: l.pensionEmployer, taxable: l.taxable, tax: l.tax, net: l.net, hrDetail:l.hrDetail,
      })));
      await this.ledger.audit(tx, ctx, 'create', 'payroll_run', run.id, { year: input.year, month: input.month, totals: t });
      return this.load(tx, run.id);
    });
  }

  private async payrollAccounts(tx: Tx) {
    const codes = Object.values(PAYROLL_ACCOUNTS);
    const rows = await tx.select({ id: accounts.id, code: accounts.code, isPostable: accounts.isPostable, isActive: accounts.isActive })
      .from(accounts).where(inArray(accounts.code, codes));
    const by = new Map(rows.filter((r) => r.isPostable && r.isActive).map((r) => [r.code, r.id]));
    const missing = codes.filter((c) => !by.has(c));
    if (missing.length) throw new BadRequestException(`Mungojnë llogaritë e pagave në planin kontabël: ${missing.join(', ')}`);
    return Object.fromEntries(Object.entries(PAYROLL_ACCOUNTS).map(([k, code]) => [k, by.get(code)!])) as Record<keyof typeof PAYROLL_ACCOUNTS, string>;
  }

  /** Anulimi: storno e regjistrimit (në datën e tij, ose në datën e dhënë nëse muaji është mbyllur). */
  cancelRun(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await lockHr(tx);
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id));
      if (!run) throw new NotFoundException('Listëpagesa nuk u gjet');
      if (run.status === 'cancelled') throw new BadRequestException('Listëpagesa është anuluar tashmë');
      const period = `${String(run.month).padStart(2, '0')}/${run.year}`;
      const reversalId = await this.ledger.reverseInTx(tx, ctx, run.journalEntryId, date, `Anulim i pagave për ${period}`);
      await tx.update(payrollRuns).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(payrollRuns.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'payroll_run', id, { date });
      return this.load(tx, id);
    });
  }

  listRuns(ctx: BusinessContext, year?: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(payrollRuns).where(year ? eq(payrollRuns.year, year) : undefined)
        .orderBy(desc(payrollRuns.year), desc(payrollRuns.month), desc(payrollRuns.createdAt)));
  }

  getRun(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  private async load(tx: Tx, id: string) {
    const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id));
    if (!run) throw new NotFoundException('Listëpagesa nuk u gjet');
    const rows = await tx.select({
      hrDetail: payrollLines.hrDetail,
      id: payrollLines.id, lineNo: payrollLines.lineNo, employeeId: payrollLines.employeeId, employeeName: payrollLines.employeeName,
      personalNo: payrollLines.personalNo, primaryEmployer: payrollLines.primaryEmployer, gross: payrollLines.gross,
      pensionEmployee: payrollLines.pensionEmployee, pensionEmployer: payrollLines.pensionEmployer, taxable: payrollLines.taxable,
      tax: payrollLines.tax, net: payrollLines.net, position: employees.position, iban: employees.iban,
    }).from(payrollLines).innerJoin(employees, eq(employees.id, payrollLines.employeeId))
      .where(eq(payrollLines.runId, id)).orderBy(asc(payrollLines.lineNo));
    const lines = rows.map(r=>{
      const hrDetail = r.hrDetail as Detail['hrDetail']|null;
      return {...r,hrDetail,iban:hrDetail ? hrDetail.iban : r.iban};
    });
    const rule = ruleFor(run.rulesFrom);
    return {
      ...run, lines, due: dueDate(run.year, run.month, rule),
      payable: { tax: run.tax, pension: new Decimal(run.pensionEmployee).plus(run.pensionEmployer).toFixed(2), net: transfers(lines) },
      employerCost: new Decimal(run.gross).plus(run.pensionEmployer).toFixed(2),
    };
  }

  /** Lista për deklaratën mujore të tatimit në paga dhe kontributeve (CSV për t'u krahasuar/plotësuar në EDI). */
  async declarationCsv(ctx: BusinessContext, id: string) {
    const { run, biz } = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({ name: businesses.name, nui: businesses.nui }).from(businesses).where(eq(businesses.id, ctx.businessId));
      return { run: await this.load(tx, id), biz: b };
    });
    if (run.status !== 'posted') throw new BadRequestException('Listëpagesa është anuluar');
    const n = (v: string) => v.replace('.', ',');
    const cell = (v: string | number | null) => {
      const s = v === null ? '' : String(v);
      return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const header = ['Nr.', 'Numri personal', 'Emri dhe mbiemri', 'Punëdhënësi', 'Paga bruto', 'Kontributi i punëtorit',
      'Kontributi i punëdhënësit', 'Kontributet gjithsej', 'Paga e tatueshme', 'Tatimi i mbajtur', 'Paga neto'];
    const rows = [
      [`Punëdhënësi: ${biz.name}`, `NUI: ${biz.nui ?? ''}`, `Periudha: ${String(run.month).padStart(2, '0')}/${run.year}`, `Afati: ${run.due}`].map(cell).join(';'),
      header.map(cell).join(';'),
      ...run.lines.map((l) => [
        l.lineNo, l.personalNo, l.employeeName, l.primaryEmployer ? 'Primar' : 'Sekondar', n(l.gross), n(l.pensionEmployee), n(l.pensionEmployer),
        n(new Decimal(l.pensionEmployee).plus(l.pensionEmployer).toFixed(2)), n(l.taxable), n(l.tax), n(l.net),
      ].map(cell).join(';')),
      ['', '', 'Gjithsej', '', n(run.gross), n(run.pensionEmployee), n(run.pensionEmployer), n(run.payable.pension), n(new Decimal(run.gross).minus(run.pensionEmployee).toFixed(2)), n(run.tax), n(run.net)].map(cell).join(';'),
    ];
    return { name: `pagat-${run.year}-${String(run.month).padStart(2, '0')}.csv`, body: '﻿' + rows.join('\r\n') + '\r\n' };
  }

  book(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadBook(tx, year));
  }

  private async loadBook(tx: Tx, year: number) {
    const rows = await tx
      .select({ l: payrollLines, month: payrollRuns.month })
      .from(payrollLines)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollLines.runId))
      .where(and(eq(payrollRuns.year, year), eq(payrollRuns.status, 'posted')))
      .orderBy(asc(payrollLines.employeeName), asc(payrollRuns.month));
    type Sum = { gross: Decimal; employeePension: Decimal; employerPension: Decimal; taxable: Decimal; tax: Decimal; net: Decimal };
    const zero = (): Sum => ({ gross: new Decimal(0), employeePension: new Decimal(0), employerPension: new Decimal(0), taxable: new Decimal(0), tax: new Decimal(0), net: new Decimal(0) });
    const add = (s: Sum, l: typeof payrollLines.$inferSelect) => {
      s.gross = s.gross.plus(l.gross); s.employeePension = s.employeePension.plus(l.pensionEmployee);
      s.employerPension = s.employerPension.plus(l.pensionEmployer); s.taxable = s.taxable.plus(l.taxable);
      s.tax = s.tax.plus(l.tax); s.net = s.net.plus(l.net);
    };
    const fmt = (s: Sum) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.toFixed(2)])) as Record<keyof Sum, string>;
    const byEmp = new Map<string, { employeeId: string; fullName: string; personalNo: string; months: Record<number, string>; sum: Sum }>();
    const byMonth = new Map<number, Sum>();
    const total = zero();
    for (const { l, month } of rows) {
      let e = byEmp.get(l.employeeId);
      if (!e) byEmp.set(l.employeeId, (e = { employeeId: l.employeeId, fullName: l.employeeName, personalNo: l.personalNo, months: {}, sum: zero() }));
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
}

export const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
