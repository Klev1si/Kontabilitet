import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, cashRegisters, cashShifts, users } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';

/** Prerjet e euros (kartëmonedha dhe monedha). */
export const DENOMINATIONS = ['500', '200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'] as const;

const amount = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Shuma: numër jo negativ me deri në 2 decimale');

export const CountSchema = z.object({
  /** Shuma e numëruar; mund të mungojë kur jepen prerjet */
  counted: amount.optional(),
  denominations: z.partialRecord(z.enum(DENOMINATIONS), z.number().int().min(0).max(100000)).optional(),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
}).refine((v) => v.counted !== undefined || v.denominations, 'Shëno shumën e numëruar ose prerjet');
export type CountInput = z.infer<typeof CountSchema>;

/** Diferencat e arkës: mungesa në shpenzime të tjera, teprica në të hyra të tjera. */
const SHORTAGE_ACCOUNT = '5900';
const OVERAGE_ACCOUNT = '4900';

const SOURCE_LABEL: Record<string, string> = {
  fiscal: 'Kuponë fiskalë', cash: 'Mandate arke', bank: 'Transfere me bankën', manual: 'Regjistrime me dorë', reversal: 'Storno', cash_shift: 'Diferenca e arkës',
};

function total(input: CountInput) {
  if (input.denominations) {
    const sum = Object.entries(input.denominations).reduce((a, [d, n]) => a.plus(new Decimal(d).times(n)), new Decimal(0));
    if (input.counted !== undefined && !sum.eq(input.counted)) throw new BadRequestException(`Prerjet japin ${sum.toFixed(2)} €, jo ${new Decimal(input.counted).toFixed(2)} €`);
    return sum;
  }
  return new Decimal(input.counted!);
}

/**
 * Turnet e arkës: hapja me paratë në sirtar, raporti X (gjendja gjatë turnit) dhe mbyllja me numërimin (raporti Z i arkës).
 * E pritura është saldoja e llogarisë së arkës në libër, që përfshin kuponët me para në dorë, mandatet dhe transferet.
 */
@Injectable()
export class CashShiftsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  /** Arkëtari (pa cash.read) punon vetëm me turnet e veta; mbikëqyrësi dhe kontabilisti me të gjitha. */
  private seesAll(ctx: BusinessContext) {
    return ctx.permissions.includes('cash.read');
  }

  private async register(tx: Tx, id: string) {
    const [r] = await tx.select({ id: cashRegisters.id, name: cashRegisters.name, ledgerAccountId: cashRegisters.ledgerAccountId, code: accounts.code })
      .from(cashRegisters).innerJoin(accounts, eq(accounts.id, cashRegisters.ledgerAccountId)).where(eq(cashRegisters.id, id));
    if (!r) throw new NotFoundException('Arka nuk u gjet');
    return r;
  }

  private async balance(tx: Tx, accountId: string) {
    const r = await tx.execute<{ b: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::numeric(18,2)::text as b
        from journal_lines l join journal_entries e on e.id = l.entry_id
       where l.account_id = ${accountId} and e.status = 'posted'`);
    return new Decimal(r.rows[0].b);
  }

  list(ctx: BusinessContext, registerId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const reg = await this.register(tx, registerId);
      const rows = await tx.execute(sql`
        select s.id, s.status, to_json(s.opened_at) #>> '{}' as "openedAt", to_json(s.closed_at) #>> '{}' as "closedAt", s.opening_counted::text as "openingCounted",
               s.opening_balance::text as "openingBalance", s.expected::text, s.counted::text, s.difference::text, s.note,
               uo.full_name as "openedBy", uc.full_name as "closedBy"
          from cash_shifts s join users uo on uo.id = s.opened_by left join users uc on uc.id = s.closed_by
         where s.cash_register_id = ${registerId}
         order by s.opened_at desc limit 100`);
      return { register: { id: reg.id, name: reg.name, code: reg.code, balance: (await this.balance(tx, reg.ledgerAccountId)).toFixed(2) }, shifts: rows.rows };
    });
  }

  open(ctx: BusinessContext, registerId: string, input: CountInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const reg = await this.register(tx, registerId);
      const [cur] = await tx.select({ id: cashShifts.id }).from(cashShifts).where(sql`${cashShifts.cashRegisterId} = ${registerId} and ${cashShifts.status} = 'open'`);
      if (cur) throw new ConflictException('Arka ka një turn të hapur: mbylleni para se të hapni tjetrin');
      const counted = total(input);
      const bal = await this.balance(tx, reg.ledgerAccountId);
      const [s] = await tx.insert(cashShifts).values({
        businessId: ctx.businessId, cashRegisterId: registerId, openedBy: ctx.userId,
        openingBalance: bal.toFixed(2), openingCounted: counted.toFixed(2), note: input.note,
      }).returning({ id: cashShifts.id });
      await this.ledger.audit(tx, ctx, 'open', 'cash_shift', s.id, { registerId, counted: counted.toFixed(2), balance: bal.toFixed(2), denominations: input.denominations });
      return this.reportTx(tx, s.id);
    });
  }

  close(ctx: BusinessContext, id: string, input: CountInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [s] = await tx.select().from(cashShifts).where(eq(cashShifts.id, id)).for('update');
      if (!s) throw new NotFoundException('Turni nuk u gjet');
      if (s.status !== 'open') throw new ConflictException('Turni është mbyllur tashmë');
      if (!this.seesAll(ctx) && s.openedBy !== ctx.userId) throw new ForbiddenException('Turnin e mbyll kush e ka hapur ose mbikëqyrësi i arkave');
      const reg = await this.register(tx, s.cashRegisterId);
      const counted = total(input);
      const expected = await this.balance(tx, reg.ledgerAccountId);
      const diff = counted.minus(expected);
      let entryId: string | null = null;
      if (!diff.isZero()) {
        const code = diff.isNeg() ? SHORTAGE_ACCOUNT : OVERAGE_ACCOUNT;
        const [acc] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, code));
        if (!acc) throw new BadRequestException(`Mungon llogaria ${code} për diferencën e arkës`);
        const a = diff.abs().toFixed(2);
        entryId = await this.ledger.insertEntry(tx, ctx, {
          date: kosovoDate(new Date()), source: 'cash_shift', post: true,
          description: `${diff.isNeg() ? 'Mungesë' : 'Tepricë'} në arkë: ${reg.name}, mbyllja e turnit`,
          lines: diff.isNeg()
            ? [{ accountId: acc.id, debit: a, credit: '0' }, { accountId: reg.ledgerAccountId, debit: '0', credit: a }]
            : [{ accountId: reg.ledgerAccountId, debit: a, credit: '0' }, { accountId: acc.id, debit: '0', credit: a }],
        });
      }
      await tx.update(cashShifts).set({
        status: 'closed', closedBy: ctx.userId, closedAt: new Date(), expected: expected.toFixed(2), counted: counted.toFixed(2),
        difference: diff.toFixed(2), denominations: input.denominations ?? null, differenceEntryId: entryId,
        note: [s.note, input.note].filter(Boolean).join(' · ') || null,
      }).where(eq(cashShifts.id, id));
      await this.ledger.audit(tx, ctx, 'close', 'cash_shift', id, { expected: expected.toFixed(2), counted: counted.toFixed(2), difference: diff.toFixed(2), entryId });
      return this.reportTx(tx, id);
    });
  }

  report(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      if (!this.seesAll(ctx)) {
        const [s] = await tx.select({ openedBy: cashShifts.openedBy }).from(cashShifts).where(eq(cashShifts.id, id));
        if (s?.openedBy !== ctx.userId) throw new NotFoundException('Turni nuk u gjet');
      }
      return this.reportTx(tx, id);
    });
  }

  /** Raporti i turnit: lëvizjet e arkës sipas burimit (të postuara gjatë turnit) dhe kuponët e pajisjeve të kësaj arke. */
  private async reportTx(tx: Tx, id: string) {
    const [s] = await tx.select({
      shift: cashShifts, openedBy: users.fullName,
    }).from(cashShifts).innerJoin(users, eq(users.id, cashShifts.openedBy)).where(eq(cashShifts.id, id));
    if (!s) throw new NotFoundException('Turni nuk u gjet');
    const sh = s.shift;
    const reg = await this.register(tx, sh.cashRegisterId);
    const until = sh.closedAt ?? new Date();
    const moves = (await tx.execute<{ source: string; receipts: string; payments: string; count: number }>(sql`
      select e.source, coalesce(sum(l.debit), 0)::numeric(18,2)::text as receipts, coalesce(sum(l.credit), 0)::numeric(18,2)::text as payments, count(distinct e.id)::int as count
        from journal_lines l join journal_entries e on e.id = l.entry_id
       where l.account_id = ${reg.ledgerAccountId} and e.status = 'posted'
         and e.posted_at >= ${sh.openedAt} and e.posted_at <= ${until}
         and e.id is distinct from ${sh.differenceEntryId}
       group by e.source order by e.source`)).rows;
    const coupons = (await tx.execute<{ type: string; count: number; total: string; cash: string }>(sql`
      select f.type, count(*)::int as count, coalesce(sum(f.total), 0)::numeric(18,2)::text as total,
             coalesce(sum((select sum((p->>'amount')::numeric) from jsonb_array_elements(f.payments) p where p->>'kind' = 'cash')), 0)::numeric(18,2)::text as cash
        from fiscal_coupons f join fiscal_devices d on d.id = f.device_id
       where d.cash_register_id = ${sh.cashRegisterId} and f.issued_at >= ${sh.openedAt} and f.issued_at <= ${until}
       group by f.type order by f.type`)).rows;
    const net = moves.reduce((a, m) => a.plus(m.receipts).minus(m.payments), new Decimal(0));
    const current = sh.status === 'open' ? await this.balance(tx, reg.ledgerAccountId) : new Decimal(sh.expected!);
    let closedBy: string | null = null;
    if (sh.closedBy) closedBy = (await tx.select({ n: users.fullName }).from(users).where(eq(users.id, sh.closedBy)))[0]?.n ?? null;
    return {
      id: sh.id, status: sh.status, register: { id: reg.id, name: reg.name, code: reg.code },
      openedAt: sh.openedAt, openedBy: s.openedBy, closedAt: sh.closedAt, closedBy,
      openingBalance: sh.openingBalance, openingCounted: sh.openingCounted,
      /** Diferenca në hapje: paratë në sirtar kundrejt librit (informative; përfshihet në diferencën e mbylljes) */
      openingDifference: new Decimal(sh.openingCounted).minus(sh.openingBalance).toFixed(2),
      movements: moves.map((m) => ({ ...m, label: SOURCE_LABEL[m.source] ?? m.source })),
      movementNet: net.toFixed(2),
      coupons,
      /** Gjatë turnit: saldoja aktuale (raporti X); pas mbylljes: e pritura në mbyllje */
      expected: current.toFixed(2),
      counted: sh.counted, difference: sh.difference, denominations: sh.denominations, differenceEntryId: sh.differenceEntryId, note: sh.note,
    };
  }

  /** Turni i hapur i arkës (nëse ka). */
  async current(ctx: BusinessContext, registerId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [s] = await tx.select({ id: cashShifts.id, openedBy: cashShifts.openedBy, openedAt: cashShifts.openedAt, name: users.fullName }).from(cashShifts)
        .innerJoin(users, eq(users.id, cashShifts.openedBy))
        .where(sql`${cashShifts.cashRegisterId} = ${registerId} and ${cashShifts.status} = 'open'`).orderBy(desc(cashShifts.openedAt));
      if (!s) return null;
      // Turni i një arkëtari tjetër: vetëm kush e ka hapur, pa shuma
      if (!this.seesAll(ctx) && s.openedBy !== ctx.userId) return { id: s.id, status: 'open' as const, foreign: true, openedBy: s.name, openedAt: s.openedAt };
      return this.reportTx(tx, s.id);
    });
  }
}
