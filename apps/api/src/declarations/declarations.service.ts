import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { PERMISSION_LABELS, type Permission } from '../common/permissions';
import { DbService, type Tx } from '../db/db.service';
import { taxDeclarations, users } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';
import { periodBounds, VatService } from '../vat/vat.service';
import { WithholdingService } from '../withholding/withholding.service';
import { CalendarService } from '../calendar/calendar.service';
import { OwnerTaxService } from '../owner-tax/owner-tax.service';

export const DECLARATION_KINDS = ['vat', 'withholding', 'payroll'] as const;
export type DeclarationKind = (typeof DECLARATION_KINDS)[number];

export const KIND_LABEL: Record<DeclarationKind, string> = {
  vat: 'Deklarata e TVSH-së',
  withholding: 'Tatimi në burim (WR)',
  payroll: 'Pagat dhe kontributet',
};

/** Leja për të parë dhe për të shënuar dorëzimin, sipas llojit. */
const PERMS: Record<DeclarationKind, { read: Permission; file: Permission }> = {
  vat: { read: 'reports.read', file: 'journal.post' },
  withholding: { read: 'reports.read', file: 'journal.post' },
  payroll: { read: 'payroll.read', file: 'payroll.manage' },
};

const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,15}(\.\d{1,2})?$/.test(v), 'Shuma me deri në 2 shifra dhjetore, jo negative');

export const FileSchema = z.object({
  kind: z.enum(DECLARATION_KINDS),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  /** Data e dorëzimit në EDI (paracaktuar: sot) */
  filedOn: z.iso.date().optional(),
  /** Numri i konfirmimit nga EDI */
  reference: z.string().trim().max(100).nullish().transform((v) => v || null),
  note: z.string().trim().max(1000).nullish().transform((v) => v || null),
  /** TVSH: teprica kërkohet të kthehet në vend që të bartet */
  refundRequested: z.boolean().default(false),
  /**
   * Shuma të deklaruara kur ndryshojnë nga ato të llogaritura (p.sh. muaji para fillimit të librave në aplikacion,
   * me tepricën që bartej nga programi i vjetër). Pa to merren shifrat e aplikacionit.
   */
  amount: money.optional(),
  carriedOut: money.optional(),
});
export type FileInput = z.infer<typeof FileSchema>;

export const CancelSchema = z.object({ reason: z.string().trim().min(3).max(500) });

const confirmation = {
  year: z.number().int().min(2020).max(2100),
  date: z.iso.date(), reference: z.string().trim().min(1).max(100),
};
export const ConfirmationSchema = z.discriminatedUnion('type', [
  z.object({ ...confirmation, type: z.literal('payment'), id: z.uuid(), amount: money.refine(v => new Decimal(v).gt(0)) }),
  z.object({ ...confirmation, type: z.literal('owner'), period: z.string().regex(/^(?:(?:IS|IL)-[1-4]|PD-0)$/) }),
]);
type ConfirmationInput = z.infer<typeof ConfirmationSchema>;
type Filing = { id: string; key: string; amount: string; filedOn: string | null; reference: string | null; runId: string | null };
type Receipt = { id: string; source: string | null; period: string | null; date: string; reference: string; amount: string | null };

@Injectable()
export class DeclarationsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly vat: VatService,
    private readonly withholding: WithholdingService,
    private readonly calendar: CalendarService,
    private readonly owner: OwnerTaxService,
  ) {}

  private async filings(tx: Tx, year: number, payroll: boolean) {
    return (await tx.execute<Filing>(sql`
      select id, kind::text || ':' || year || '-' || month as key, amount::text, filed_on::text as "filedOn",
             reference, snapshot->>'payrollRunId' as "runId"
        from tax_declarations where status = 'filed' and year = ${year} and (kind <> 'payroll' or ${payroll})
      union all
      select id, 'prepayment:' || year || '-' || quarter, amount::text, null, null, null
        from tax_prepayments where status = 'posted' and year = ${year}
      union all
      select id, 'annual-return:' || year, greatest(payable, 0)::text, filed_at::date::text, null, null
        from income_tax_returns where status = 'filed' and year = ${year}
    `)).rows;
  }

  async center(ctx: BusinessContext, year: number, individual: boolean) {
    const today = kosovoDate(new Date());
    const payroll = ctx.permissions.includes('payroll.read');
    // Afatet e dhjetorit, TM4 dhe deklaratës vjetore bien në vitin pasues.
    const calendar = await this.calendar.taxYear(ctx, year, today);
    const { filings, receipts, runs } = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => ({
      filings: await this.filings(tx, year, payroll),
      receipts: (await tx.execute<Receipt>(sql`
        select id, coalesce(declaration_id,prepayment_id,return_id) as source, owner_period as period,
               confirmed_on::text as date, reference, amount::text
        from tax_confirmations where year = ${year} order by confirmed_on, created_at`)).rows,
      runs: payroll ? (await tx.execute<{ id: string; month: number }>(sql`
        select id, month from payroll_runs where year = ${year} and status = 'posted'`)).rows : [],
    }));
    const rows = calendar.flatMap(c => {
      if (!['vat','withholding','payroll','prepayment','annual_return'].includes(c.kind)) return [];
      if (c.kind === 'payroll' && !payroll) return [];
      if (individual && ['prepayment','annual_return'].includes(c.kind)) return [];
      const [y, period] = c.key.split(':')[1].split('-').map(Number);
      if (y !== year) return [];
      const month = c.kind === 'annual_return' ? 12 : c.kind === 'prepayment' ? period * 3 : period;
      const f = filings.find(r => r.key === c.key);
      const payments = f ? receipts.filter(r => r.source === f.id) : [];
      const paid = payments.reduce((sum, r) => sum.plus(r.amount!), new Decimal(0));
      const runId = f?.runId ?? (c.kind === 'payroll' ? runs.find(r => r.month === month)?.id : undefined);
      return [{
        key: c.key, title: c.title, kind: c.kind, month, due: c.date, end: periodBounds(year, month).to,
        href: runId ? 'payroll/' + runId : c.href, id: f?.id, filedOn: f?.filedOn, reference: f?.reference,
        amount: f?.amount, paid: paid.toFixed(2), remaining: f ? new Decimal(f.amount).minus(paid).toFixed(2) : null,
        payments,
      }];
    });
    const owner = individual ? await this.owner.overview(ctx, year, today) : null;
    return { today, rows, owner: owner && {
      quarters: owner.quarters, annual: owner.annual, warnings: owner.warnings,
      filings: receipts.filter(r => r.period), payments: owner.payments.map(p => ({
        id: p.id, quarter: p.quarter, kind: p.kind, date: p.date, amount: p.amount, reference: p.note,
      })),
    }};
  }

  preview(ctx: BusinessContext, kind: DeclarationKind, year: number, month: number) {
    this.need(ctx, kind, 'read');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const { amount, carriedOut, snapshot } = await this.compute(tx, ctx, kind, year, month);
      return { amount, carriedOut, snapshot };
    });
  }

  async confirm(ctx: BusinessContext, input: ConfirmationInput) {
    const today = kosovoDate(new Date());
    if (input.date > today) throw new BadRequestException('Data nuk mund të jetë në të ardhmen.');
    const payroll = ctx.permissions.includes('payroll.read');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      let declaration = null, prepayment = null, annual = null;
      if (input.type === 'payment') {
        // Serialize partial payments and re-read the source after acquiring its lock.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('tax_receipt:' || ${input.id}::text))`);
        const f = (await this.filings(tx, input.year, payroll)).find(r => r.id === input.id);
        if (!f) throw new NotFoundException('Deklarata aktive nuk u gjet.');
        if (f.key.startsWith('payroll:') && !ctx.permissions.includes('payroll.manage')) throw new ForbiddenException();
        if (f.key.startsWith('prepayment:')) prepayment = f.id;
        else if (f.key.startsWith('annual-return:')) annual = f.id;
        else declaration = f.id;
        const source = prepayment ? sql`tax_prepayments` : annual ? sql`income_tax_returns` : sql`tax_declarations`;
        const active = await tx.execute(sql`select id from ${source} where id = ${f.id}
          and status = ${prepayment ? 'posted' : 'filed'} for update`);
        if (!active.rows.length) throw new ConflictException('Statusi i deklaratës ndryshoi. Rifresko faqen.');
        const [prev] = (await tx.execute<{ paid: string }>(sql`
          select coalesce(sum(amount),0)::text as paid from tax_confirmations
          where coalesce(declaration_id,prepayment_id,return_id) = ${f.id}::uuid`)).rows;
        if (new Decimal(prev.paid).plus(input.amount).gt(f.amount)) throw new BadRequestException('Pagesa tejkalon shumën e mbetur.');
      } else {
        const [form, q] = input.period.split('-');
        const [settings] = (await tx.execute<{ regime: string }>(sql`select regime from owner_tax_settings`)).rows;
        const allowed = (settings?.regime ?? 'small') === 'small' ? ['IS'] : ['IL', 'PD'];
        if (!allowed.includes(form)) {
          throw new BadRequestException('Formulari nuk përputhet me regjimin e pronarit.');
        }
        if (input.date <= periodBounds(input.year, Number(q) * 3 || 12).to) throw new BadRequestException('Periudha nuk ka përfunduar në datën e shënuar.');
      }
      const [row] = (await tx.execute<{ id: string }>(sql`
        insert into tax_confirmations (business_id, year, declaration_id, prepayment_id, return_id, owner_period,
                                       confirmed_on, reference, amount, created_by)
        values (${ctx.businessId}, ${input.year}, ${declaration}, ${prepayment}, ${annual},
                ${input.type === 'owner' ? input.period : null}, ${input.date}, ${input.reference},
                ${input.type === 'payment' ? input.amount : null}, ${ctx.userId})
        on conflict do nothing returning id`)).rows;
      if (!row) throw new ConflictException('Ky konfirmim është regjistruar tashmë.');
      await this.ledger.audit(tx, ctx, 'confirm', 'tax_confirmation', row.id, input);
      return row;
    });
  }

  /** Deklaratat e një viti (të gjitha llojet që përdoruesi mund të shohë), përfshirë të anuluarat. */
  list(ctx: BusinessContext, year: number) {
    const kinds = DECLARATION_KINDS.filter((k) => ctx.permissions.includes(PERMS[k].read));
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select({
        id: taxDeclarations.id, kind: taxDeclarations.kind, year: taxDeclarations.year, month: taxDeclarations.month, status: taxDeclarations.status,
        filedOn: taxDeclarations.filedOn, reference: taxDeclarations.reference, amount: taxDeclarations.amount, carriedOut: taxDeclarations.carriedOut,
        refundRequested: taxDeclarations.refundRequested, note: taxDeclarations.note, snapshot: taxDeclarations.snapshot,
        filedByName: users.fullName, createdAt: taxDeclarations.createdAt, cancelledAt: taxDeclarations.cancelledAt,
      }).from(taxDeclarations).innerJoin(users, eq(users.id, taxDeclarations.filedBy))
        .where(and(eq(taxDeclarations.year, year)))
        .orderBy(asc(taxDeclarations.month), asc(taxDeclarations.kind), asc(taxDeclarations.createdAt));
      return rows.filter((r) => (kinds as string[]).includes(r.kind)).map((r) => ({ ...r, label: KIND_LABEL[r.kind] }));
    });
  }

  /** Statusi i dorëzimit për një muaj dhe lloj (për panelin dhe faqet). */
  static async filedTx(tx: Tx, kind: DeclarationKind, year: number, month: number) {
    const [d] = await tx.select({ id: taxDeclarations.id, filedOn: taxDeclarations.filedOn, reference: taxDeclarations.reference, amount: taxDeclarations.amount })
      .from(taxDeclarations)
      .where(and(eq(taxDeclarations.kind, kind), eq(taxDeclarations.year, year), eq(taxDeclarations.month, month), eq(taxDeclarations.status, 'filed')));
    return d ?? null;
  }

  /**
   * Shënon deklaratën si të dorëzuar dhe ruan shifrat e saj. Muaji duhet të ketë mbaruar.
   * TVSH: teprica e këtij muaji bartet në muajin pasues, përveç kur kërkohet rimbursim.
   */
  file(ctx: BusinessContext, input: FileInput) {
    this.need(ctx, input.kind, 'file');
    const today = kosovoDate(new Date());
    const { to } = periodBounds(input.year, input.month);
    if (to >= today) throw new BadRequestException('Deklarata dorëzohet pasi mbaron muaji');
    const filedOn = input.filedOn ?? today;
    if (filedOn <= to) throw new BadRequestException('Data e dorëzimit duhet të jetë pas fundit të muajit');
    if (filedOn > today) throw new BadRequestException('Data e dorëzimit nuk mund të jetë në të ardhmen');
    if (input.kind !== 'vat' && (input.refundRequested || input.carriedOut !== undefined)) {
      throw new BadRequestException('Rimbursimi dhe teprica që bartet vlejnë vetëm për TVSH-në');
    }

    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('declaration:' || ${ctx.businessId}::text || ${input.kind}))`);
      if (await DeclarationsService.filedTx(tx, input.kind, input.year, input.month)) {
        throw new ConflictException(`${KIND_LABEL[input.kind]} për ${input.month}/${input.year} është shënuar tashmë si e dorëzuar; anuloje për ta regjistruar sërish`);
      }
      const computed = await this.compute(tx, ctx, input.kind, input.year, input.month);

      let amount = new Decimal(input.amount ?? computed.amount);
      let carriedOut = new Decimal(input.kind === 'vat' ? (input.carriedOut ?? computed.carriedOut) : 0);
      if (input.kind === 'vat' && input.amount !== undefined && input.carriedOut === undefined && amount.gt(0)) carriedOut = new Decimal(0);
      if (input.refundRequested) {
        if (carriedOut.isZero()) throw new BadRequestException('Rimbursim kërkohet vetëm kur ka tepricë');
        carriedOut = new Decimal(0);
      }
      if (amount.gt(0) && carriedOut.gt(0)) throw new BadRequestException('Deklarata ka ose shumë për pagesë ose tepricë, jo të dyja');
      amount = amount.toDecimalPlaces(2);

      const [row] = await tx.insert(taxDeclarations).values({
        businessId: ctx.businessId, kind: input.kind, year: input.year, month: input.month, filedOn, reference: input.reference, note: input.note,
        amount: amount.toFixed(2), carriedOut: carriedOut.toFixed(2), refundRequested: input.refundRequested,
        snapshot: { ...computed.snapshot, computedAmount: computed.amount, computedCarriedOut: computed.carriedOut, overridden: input.amount !== undefined || input.carriedOut !== undefined },
        filedBy: ctx.userId,
      }).returning();
      await this.ledger.audit(tx, ctx, 'file', 'tax_declaration', row.id, { kind: input.kind, year: input.year, month: input.month, amount: row.amount, carriedOut: row.carriedOut });
      return { ...row, label: KIND_LABEL[row.kind] };
    });
  }

  cancel(ctx: BusinessContext, id: string, reason: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [d] = await tx.select().from(taxDeclarations).where(eq(taxDeclarations.id, id)).for('update');
      if (!d) throw new NotFoundException('Deklarata nuk u gjet');
      this.need(ctx, d.kind, 'file');
      if (d.status !== 'filed') throw new BadRequestException('Deklarata është anuluar tashmë');
      const [row] = await tx.update(taxDeclarations).set({ status: 'cancelled', cancelledBy: ctx.userId, cancelledAt: new Date() }).where(eq(taxDeclarations.id, id)).returning();
      await this.ledger.audit(tx, ctx, 'cancel', 'tax_declaration', id, { reason });
      return { ...row, label: KIND_LABEL[row.kind] };
    });
  }

  private need(ctx: BusinessContext, kind: DeclarationKind, what: 'read' | 'file') {
    const p = PERMS[kind][what];
    if (!ctx.permissions.includes(p)) throw new ForbiddenException(`Roli juaj nuk lejon ${PERMISSION_LABELS[p]}`);
  }

  /** Shifrat e aplikacionit për muajin, që ruhen si pamje e deklaratës. */
  private async compute(tx: Tx, ctx: BusinessContext, kind: DeclarationKind, year: number, month: number) {
    if (kind === 'vat') {
      const v = await this.vat.periodTx(tx, ctx, year, month);
      const s = v.summary;
      return {
        amount: s.payable, carriedOut: s.credit,
        snapshot: {
          outputVat: s.outputVat, inputVat: s.inputVat, carriedIn: s.carriedIn, netVat: s.netVat,
          taxable18: s.taxable18, outputVat18: s.outputVat18, taxable8: s.taxable8, outputVat8: s.outputVat8,
          zeroRated: s.zeroRated, exempt: s.exempt, purchasesNet: s.purchasesNet, inputVat18: s.inputVat18, inputVat8: s.inputVat8,
          importVat: s.importVat, nonDeductibleVat: s.nonDeductibleVat,
        },
      };
    }
    if (kind === 'withholding') {
      const w = await this.withholding.periodTx(tx, year, month);
      return {
        amount: w.total, carriedOut: '0.00',
        snapshot: { total: w.total, count: w.rows.length, byCategory: w.byCategory.map((c) => ({ category: c.category, base: c.base, amount: c.amount, count: c.count })) },
      };
    }
    const r = (await tx.execute<{ id: string; employeeCount: number; gross: string; tax: string; pensionEmployee: string; pensionEmployer: string }>(sql`
      select id, employee_count as "employeeCount", gross::text, tax::text, pension_employee::text as "pensionEmployee", pension_employer::text as "pensionEmployer"
        from payroll_runs where year = ${year} and month = ${month} and status = 'posted'`)).rows[0];
    if (!r) throw new BadRequestException('Listëpagesa e këtij muaji nuk është postuar; llogarite para se ta shënosh deklaratën');
    const amount = new Decimal(r.tax).plus(r.pensionEmployee).plus(r.pensionEmployer);
    return {
      amount: amount.toFixed(2), carriedOut: '0.00',
      snapshot: { payrollRunId: r.id, employees: r.employeeCount, gross: r.gross, tax: r.tax, pensionEmployee: r.pensionEmployee, pensionEmployer: r.pensionEmployer },
    };
  }
}
