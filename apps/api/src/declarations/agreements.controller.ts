import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';

const reference = z.string().trim().min(1).max(120);
const money = z.string().trim().transform(s => s.replace(',', '.')).refine(s => /^\d{1,16}(\.\d{1,2})?$/.test(s), 'Shëno shumën në euro me deri në dy shifra pas presjes.');
const positive = money.refine(v => Number(v) > 0, 'Shuma duhet të jetë pozitive.');
const recordedDate = z.iso.date().refine(d => d <= kosovoDate(new Date()), 'Data nuk mund të jetë në të ardhmen.');
const agreement = z.object({
  reference, signedOn: recordedDate, amount: positive,
  installments: z.array(z.object({ due: z.iso.date(), amount: positive })).min(1),
});
const payment = z.object({ position: z.number().int().positive(), paidOn: recordedDate, reference, amount: positive });
const statement = z.object({ asOf: recordedDate, balance: money, interest: money.nullish(), penalties: money.nullish() });

@Controller('businesses/:businessId/agreements')
@UseGuards(BusinessGuard)
export class AgreementsController {
  constructor(private readonly db: DbService, private readonly ledger: LedgerService) {}

  @Get()
  @RequirePermission('reports.read')
  list(@Ctx() ctx: BusinessContext) {
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const plans = (await tx.execute<{id: string; reference: string; signedOn: string; amount: string}>(sql`
        select id, reference, signed_on::text as "signedOn", amount::text
        from atk_agreements order by signed_on desc, created_at desc`)).rows;
      const rows = (await tx.execute<{agreement: string; position: number; due: string; amount: string}>(sql`
        select agreement_id as agreement, position, due::text, amount::text from atk_installments order by position`)).rows;
      const receipts = (await tx.execute<{id: string; agreement: string; position: number; paidOn: string; amount: string; reference: string}>(sql`
        select id, agreement_id as agreement, position, paid_on::text as "paidOn", amount::text, reference
        from atk_receipts order by paid_on, created_at`)).rows;
      const statements = (await tx.execute<{agreement: string; asOf: string; balance: string; interest: string | null; penalties: string | null}>(sql`
        select agreement_id as agreement, as_of::text as "asOf", balance::text, interest::text, penalties::text
        from atk_statements order by as_of desc`)).rows;
      const today = kosovoDate(new Date());
      return { today, plans: plans.map(p => {
        const payments = receipts.filter(r => r.agreement === p.id);
        const total = (list: typeof payments) => list.reduce((sum, r) => sum.plus(r.amount), new Decimal(0));
        const paid = total(payments);
        return {
          ...p, paid: paid.toFixed(2), remaining: new Decimal(p.amount).minus(paid).toFixed(2),
          installments: rows.filter(i => i.agreement === p.id).map(i => {
            const history = payments.filter(r => r.position === i.position);
            const remaining = new Decimal(i.amount).minus(total(history));
            return { ...i, history, remaining: remaining.toFixed(2), overdue: remaining.gt(0) && i.due < today };
          }),
          statements: statements.filter(s => s.agreement === p.id).map(s => {
            const expected = new Decimal(p.amount).minus(total(payments.filter(r => r.paidOn <= s.asOf)));
            return { ...s, expected: expected.toFixed(2), difference: new Decimal(s.balance).minus(expected).toFixed(2) };
          }),
        };
      }) };
    });
  }

  private requireWrite(ctx: BusinessContext) {
    if (!ctx.permissions.includes('journal.post')) throw new ForbiddenException('Nuk keni leje për regjistrim.');
  }

  @Post()
  @RequirePermission('reports.read')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(agreement)) input: z.infer<typeof agreement>) {
    this.requireWrite(ctx);
    let previous = input.signedOn;
    let sum = new Decimal(0);
    for (const i of input.installments) {
      if (i.due < previous) throw new BadRequestException('Kontrollo rendin e datave të kësteve dhe datën e nënshkrimit.');
      previous = i.due;
      sum = sum.plus(i.amount);
    }
    if (!sum.eq(input.amount)) throw new BadRequestException('Shuma e kësteve duhet të përputhet me totalin e planit.');
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const [plan] = (await tx.execute<{id: string}>(sql`
        insert into atk_agreements (business_id, reference, signed_on, amount, created_by)
        values (${ctx.businessId}, ${input.reference}, ${input.signedOn}, ${input.amount}, ${ctx.userId})
        on conflict do nothing returning id`)).rows;
      if (!plan) throw new ConflictException('Kjo marrëveshje është regjistruar tashmë.');
      await tx.execute(sql`insert into atk_installments (business_id, agreement_id, position, due, amount) values
        ${sql.join(input.installments.map((i, n) => sql`(${ctx.businessId}, ${plan.id}, ${n + 1}, ${i.due}, ${i.amount})`), sql`, `)}`);
      await this.ledger.audit(tx, ctx, 'create', 'atk_agreement', plan.id, input);
      return plan;
    });
  }

  @Post(':id/payments')
  @RequirePermission('reports.read')
  pay(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(payment)) input: z.infer<typeof payment>) {
    this.requireWrite(ctx);
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('atk:' || ${id}::text))`);
      const [i] = (await tx.execute<{ remaining: string }>(sql`
        select (i.amount - coalesce(sum(r.amount),0))::text as remaining
        from atk_installments i left join atk_receipts r using (business_id, agreement_id, position)
        where i.agreement_id = ${id} and i.position = ${input.position} group by i.amount`)).rows;
      if (!i) throw new NotFoundException('Kësti nuk u gjet.');
      if (new Decimal(input.amount).gt(i.remaining)) throw new BadRequestException('Shuma tejkalon mbetjen e këtij kësti. Kontrollo ndarjen sipas ATK-së.');
      const [r] = (await tx.execute<{ id: string }>(sql`
        insert into atk_receipts (business_id, agreement_id, position, paid_on, reference, amount, created_by)
        values (${ctx.businessId}, ${id}, ${input.position}, ${input.paidOn}, ${input.reference}, ${input.amount}, ${ctx.userId})
        on conflict do nothing returning id`)).rows;
      if (!r) throw new ConflictException('Kjo referencë ekziston te kësti.');
      await this.ledger.audit(tx, ctx, 'payment', 'atk_agreement', id, { ...input, receiptId: r.id });
      return r;
    });
  }

  @Post(':id/statements')
  @RequirePermission('reports.read')
  reconcile(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(statement)) input: z.infer<typeof statement>) {
    this.requireWrite(ctx);
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const [plan] = (await tx.execute<{ signed: string }>(sql`select signed_on::text as signed from atk_agreements where id = ${id}`)).rows;
      if (!plan) throw new NotFoundException('Marrëveshja nuk u gjet.');
      if (input.asOf < plan.signed) throw new BadRequestException('Pasqyra është para marrëveshjes.');
      const [s] = (await tx.execute<{ id: string }>(sql`
        insert into atk_statements (business_id,agreement_id,as_of,balance,interest,penalties,created_by)
        values (${ctx.businessId},${id},${input.asOf},${input.balance},${input.interest ?? null},${input.penalties ?? null},${ctx.userId})
        on conflict do nothing returning id`)).rows;
      if (!s) throw new ConflictException('Pasqyra për këtë datë është regjistruar.');
      await this.ledger.audit(tx, ctx, 'statement', 'atk_agreement', id, { ...input, statementId: s.id });
      return s;
    });
  }
}
