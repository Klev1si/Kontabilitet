import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { loadVatStatus, vatActiveOn } from '../common/vat-status';
import { DbService, type Tx } from '../db/db.service';
import { accounts, partners, projectPositions, projects, projectSituationLines, projectSituations } from '../db/schema';
import { InvoiceSchema, InvoicesService } from '../invoices/invoices.service';
import { LedgerService } from '../ledger/ledger.service';

const D = (v: Decimal.Value) => new Decimal(v);
const money = (v: Decimal.Value) => D(v).toFixed(2);
const pct = (a: Decimal, b: Decimal) => (b.isZero() ? null : a.div(b).times(100).toDecimalPlaces(1).toNumber());
const amount = (scale: number, label: string) => z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => new RegExp(`^\\d{1,14}(\\.\\d{1,${scale}})?$`).test(v), `${label}: numër pozitiv me deri në ${scale} decimale`);
const optional = <T extends z.ZodTypeAny>(t: T) => z.union([t, z.literal(''), z.null()]).optional().transform((v) => (v === '' || v === undefined ? null : v));

export const ProjectSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9._/-]{1,20}$/, 'Kodi: deri në 20 shkronja, shifra ose . _ / -'),
  name: z.string().trim().min(2).max(200),
  partnerId: optional(z.uuid()),
  startDate: optional(z.iso.date()),
  endDate: optional(z.iso.date()),
  contractValue: optional(amount(2, 'Vlera e kontratës')),
  budget: optional(amount(2, 'Buxheti')),
  retentionPercent: amount(2, 'Garancia').default('0').refine((v) => Number(v) <= 30, 'Garancia deri në 30%'),
  revenueAccountId: optional(z.uuid()),
  vatRate: z.union([z.string(), z.number()]).transform((v) => String(Number(v))).refine((v) => ['0', '8', '18'].includes(v), 'TVSH: 18, 8 ose 0').default('18'),
  notes: optional(z.string().trim().max(2000)),
}).refine((p) => !p.startDate || !p.endDate || p.endDate >= p.startDate, { message: 'Mbarimi është para fillimit', path: ['endDate'] });

export const PositionSchema = z.object({
  code: z.string().trim().min(1).max(20),
  description: z.string().trim().min(2).max(500),
  unit: z.string().trim().min(1).max(20),
  quantity: amount(3, 'Sasia').refine((v) => Number(v) > 0, 'Sasia duhet të jetë më e madhe se 0'),
  unitPrice: amount(4, 'Çmimi'),
});
export const PositionsSchema = z.object({ positions: z.array(PositionSchema).min(1).max(1000) });

export const SituationSchema = z.object({
  date: z.iso.date(),
  dueDate: optional(z.iso.date()),
  lines: z.array(z.object({ positionId: z.uuid(), cumulative: amount(3, 'Sasia e kryer') })).min(1).max(1000),
});

/**
 * Projektet / qendrat e kostos: fitimi i projektit lexohet nga rreshtat e librit me projektin (faturat, daljet e
 * materialit, regjistrimet me dorë, kthimet). Për ndërtimin: preventivi dhe situacionet që krijojnë faturën e shitjes.
 */
@Injectable()
export class ProjectsService {
  constructor(private readonly dbs: DbService, private readonly invoices: InvoicesService, private readonly ledger: LedgerService) {}

  /** Të hyrat dhe kostot sipas projektit nga libri (pa mbylljen e vitit). */
  private async figures(tx: Tx, projectId?: string) {
    const rows = (await tx.execute<{ id: string; revenue: string; costs: string }>(sql`
      select l.project_id as id,
             coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit end), 0)::numeric(18,2)::text as revenue,
             coalesce(sum(case when a.type = 'expense' then l.debit - l.credit end), 0)::numeric(18,2)::text as costs
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and l.project_id is not null ${projectId ? sql`and l.project_id = ${projectId}` : sql``}
         and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'
       group by l.project_id`)).rows;
    return new Map(rows.map((r) => [r.id, { revenue: D(r.revenue), costs: D(r.costs) }]));
  }

  list(ctx: BusinessContext) {
    const reports = ctx.permissions.includes('reports.read');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.select({
        id: projects.id, code: projects.code, name: projects.name, status: projects.status, partnerId: projects.partnerId, partnerName: partners.name,
        startDate: projects.startDate, endDate: projects.endDate, contractValue: projects.contractValue, budget: projects.budget,
      }).from(projects).leftJoin(partners, eq(partners.id, projects.partnerId)).orderBy(asc(projects.status), asc(projects.code));
      if (!reports) return rows.map((r) => ({ ...r, figures: null }));
      const f = await this.figures(tx);
      return rows.map((r) => {
        const x = f.get(r.id) ?? { revenue: D(0), costs: D(0) };
        const result = x.revenue.minus(x.costs);
        return {
          ...r, figures: {
            revenue: money(x.revenue), costs: money(x.costs), result: money(result), margin: pct(result, x.revenue),
            billedPct: r.contractValue ? pct(x.revenue, D(r.contractValue)) : null, budgetPct: r.budget ? pct(x.costs, D(r.budget)) : null,
          },
        };
      });
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, ctx, id));
  }

  private async load(tx: Tx, ctx: BusinessContext, id: string) {
    const [p] = await tx.select({ project: projects, partnerName: partners.name }).from(projects).leftJoin(partners, eq(partners.id, projects.partnerId)).where(eq(projects.id, id));
    if (!p) throw new NotFoundException('Projekti nuk u gjet');
    const positions = await this.positions(tx, id);
    const situations = (await tx.execute<{ id: string; number: number; date: string; net: string; retention: string; invoiceId: string | null; invoiceNumber: string | null; invoiceStatus: string | null; lines: number }>(sql`
      select s.id, s.number, s.date::text, s.net::text, s.retention::text, s.invoice_id as "invoiceId", i.number as "invoiceNumber", i.status::text as "invoiceStatus",
             (select count(*) from project_situation_lines l where l.situation_id = s.id)::int as lines
        from project_situations s left join invoices i on i.id = s.invoice_id
       where s.project_id = ${id} order by s.number desc`)).rows
      .map((s) => ({ ...s, valid: !!s.invoiceId && s.invoiceStatus !== 'cancelled' }));
    const contracted = positions.reduce((s, x) => s.plus(x.value), D(0));
    const done = positions.reduce((s, x) => s.plus(x.doneValue), D(0));
    const retentionHeld = situations.filter((s) => s.invoiceStatus === 'issued').reduce((s, x) => s.plus(x.retention), D(0));
    const base = { ...p.project, partnerName: p.partnerName, positions, situations,
      boq: positions.length ? { contracted: money(contracted), done: money(done), donePct: pct(done, contracted) } : null,
      retentionHeld: money(retentionHeld) };
    if (!ctx.permissions.includes('reports.read')) return { ...base, figures: null, costs: [], documents: [] };

    const x = (await this.figures(tx, id)).get(id) ?? { revenue: D(0), costs: D(0) };
    const result = x.revenue.minus(x.costs);
    const costs = (await tx.execute<{ code: string; name: string; amount: string }>(sql`
      select a.code, a.name, sum(l.debit - l.credit)::numeric(18,2)::text as amount
        from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
       where e.status = 'posted' and l.project_id = ${id} and a.type = 'expense'
         and coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'
       group by a.code, a.name having sum(l.debit - l.credit) <> 0 order by 3 desc`)).rows;
    // Dokumentet: faturat me rreshta të projektit, daljet e materialit dhe regjistrimet me dorë
    const documents = (await tx.execute<{ type: string; id: string; number: string | null; date: string; partner: string | null; status: string; amount: string; href: string }>(sql`
      select * from (
        select case when i.kind = 'sales' then 'sales' else 'purchase' end as type, i.id, i.number, i.issue_date::text as date, p.name as partner,
               i.status::text as status, sum(l.net)::numeric(18,2)::text as amount, 'invoices/' || i.id as href
          from invoice_lines l join invoices i on i.id = l.invoice_id join partners p on p.id = i.partner_id
         where l.project_id = ${id} group by i.id, p.name
        union all
        select 'stock', d.id, d.number, d.date::text, null, d.status::text,
               (-coalesce((select sum(m.value) from stock_movements m where m.document_id = d.id and not m.reversal), 0))::numeric(18,2)::text, 'inventory/' || d.id
          from stock_documents d where d.project_id = ${id}
        union all
        select 'journal', e.id, e.number::text, e.date::text, null, e.status::text, sum(l.debit)::numeric(18,2)::text, 'journal'
          from journal_lines l join journal_entries e on e.id = l.entry_id
         where l.project_id = ${id} and e.source = 'manual' group by e.id) t
       order by date desc limit 200`)).rows;
    return {
      ...base, costs, documents,
      figures: {
        revenue: money(x.revenue), costs: money(x.costs), result: money(result), margin: pct(result, x.revenue),
        billedPct: p.project.contractValue ? pct(x.revenue, D(p.project.contractValue)) : null,
        budgetPct: p.project.budget ? pct(x.costs, D(p.project.budget)) : null,
        budgetLeft: p.project.budget ? money(D(p.project.budget).minus(x.costs)) : null,
      },
    };
  }

  /** Pozicionet me sasinë e kryer sipas situacioneve të vlefshme (fatura jo e anuluar). */
  private async positions(tx: Tx, projectId: string) {
    const rows = (await tx.execute<{ id: string; lineNo: number; code: string; description: string; unit: string; quantity: string; unitPrice: string; done: string; used: boolean }>(sql`
      select p.id, p.line_no as "lineNo", p.code, p.description, p.unit, p.quantity::text, p.unit_price::text as "unitPrice",
             coalesce((select max(l.cumulative) from project_situation_lines l join project_situations s on s.id = l.situation_id
                         join invoices i on i.id = s.invoice_id and i.status <> 'cancelled' where l.position_id = p.id), 0)::numeric(18,3)::text as done,
             exists (select 1 from project_situation_lines l where l.position_id = p.id) as used
        from project_positions p where p.project_id = ${projectId} order by p.line_no`)).rows;
    return rows.map((r) => {
      const value = D(r.quantity).times(r.unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const doneValue = D(r.done).times(r.unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return { ...r, value: money(value), doneValue: money(doneValue), donePct: pct(D(r.done), D(r.quantity)) };
    });
  }

  create(ctx: BusinessContext, input: z.infer<typeof ProjectSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.assertFree(tx, input.code);
      const [p] = await tx.insert(projects).values({ ...input, businessId: ctx.businessId, createdBy: ctx.userId }).returning({ id: projects.id });
      await this.ledger.audit(tx, ctx, 'create', 'project', p.id, input);
      return this.load(tx, ctx, p.id);
    });
  }

  update(ctx: BusinessContext, id: string, input: z.infer<typeof ProjectSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, id);
      await this.assertFree(tx, input.code, id);
      await tx.update(projects).set(input).where(eq(projects.id, id));
      await this.ledger.audit(tx, ctx, 'update', 'project', id, input);
      return this.load(tx, ctx, id);
    });
  }

  setStatus(ctx: BusinessContext, id: string, status: 'active' | 'closed') {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status === status) throw new BadRequestException(status === 'closed' ? 'Projekti është i mbyllur' : 'Projekti është aktiv');
      if (status === 'closed') {
        const [d] = (await tx.execute<{ n: number }>(sql`
          select count(distinct i.id)::int as n from invoice_lines l join invoices i on i.id = l.invoice_id where l.project_id = ${id} and i.status = 'draft'`)).rows;
        if (d.n > 0) throw new BadRequestException(`Projekti ka ${d.n} fatura në draft: lëshojini ose fshijini para mbylljes`);
      }
      await tx.update(projects).set({ status, endDate: status === 'closed' ? (p.endDate ?? sql`current_date`) : p.endDate }).where(eq(projects.id, id));
      await this.ledger.audit(tx, ctx, status === 'closed' ? 'close' : 'reopen', 'project', id);
      return this.load(tx, ctx, id);
    });
  }

  addPositions(ctx: BusinessContext, id: string, input: z.infer<typeof PositionsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status === 'closed') throw new BadRequestException('Projekti është i mbyllur');
      const codes = new Set<string>();
      for (const x of input.positions) {
        if (codes.has(x.code)) throw new BadRequestException(`Kodi ${x.code} përsëritet`);
        codes.add(x.code);
      }
      const existing = new Set((await tx.select({ code: projectPositions.code }).from(projectPositions).where(eq(projectPositions.projectId, id))).map((r) => r.code));
      const dup = input.positions.find((x) => existing.has(x.code));
      if (dup) throw new BadRequestException(`Pozicioni ${dup.code} ekziston`);
      const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(line_no), 0) + 1 as next from project_positions where project_id = ${id}`)).rows;
      await tx.insert(projectPositions).values(input.positions.map((x, i) => ({ ...x, businessId: ctx.businessId, projectId: id, lineNo: next + i })));
      await this.ledger.audit(tx, ctx, 'add_positions', 'project', id, { count: input.positions.length });
      return this.load(tx, ctx, id);
    });
  }

  updatePosition(ctx: BusinessContext, id: string, positionId: string, input: z.infer<typeof PositionSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, id);
      const r = await tx.update(projectPositions).set(input).where(and(eq(projectPositions.id, positionId), eq(projectPositions.projectId, id))).returning({ id: projectPositions.id });
      if (!r.length) throw new NotFoundException('Pozicioni nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update_position', 'project', id, { positionId, ...input });
      return this.load(tx, ctx, id);
    });
  }

  deletePosition(ctx: BusinessContext, id: string, positionId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, id);
      const r = await tx.delete(projectPositions).where(and(eq(projectPositions.id, positionId), eq(projectPositions.projectId, id))).returning({ code: projectPositions.code });
      if (!r.length) throw new NotFoundException('Pozicioni nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete_position', 'project', id, { positionId, code: r[0].code });
      return this.load(tx, ctx, id);
    });
  }

  /**
   * Situacioni: sasitë e kryera deri në datë (kumulative). Faturohet diferenca nga situacioni i mëparshëm i vlefshëm,
   * si faturë shitjeje në draft te investitori, me rreshtat e projektit; garancia shënohet në faturë dhe në situacion.
   */
  createSituation(ctx: BusinessContext, id: string, input: z.infer<typeof SituationSchema>) {
    if (!ctx.permissions.includes('invoices.create')) throw new ForbiddenException('Situacioni krijon faturë: duhet leja për krijimin e faturave');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status === 'closed') throw new BadRequestException('Projekti është i mbyllur');
      if (!p.partnerId) throw new BadRequestException('Zgjidh investitorin (klientin) e projektit');
      const positions = new Map((await this.positions(tx, id)).map((x) => [x.id, x]));
      const lines: { position: ReturnType<typeof positions.get> & object; quantity: Decimal; cumulative: Decimal }[] = [];
      for (const l of input.lines) {
        const pos = positions.get(l.positionId);
        if (!pos) throw new BadRequestException('Pozicioni nuk është i këtij projekti');
        const cum = D(l.cumulative);
        if (cum.lt(pos.done)) throw new BadRequestException(`${pos.code}: sasia e kryer nuk zbret nën ${D(pos.done).toString()} ${pos.unit} (situacionet e mëparshme)`);
        if (cum.gt(pos.quantity)) throw new BadRequestException(`${pos.code}: kryer ${cum.toString()} nga ${D(pos.quantity).toString()} ${pos.unit} të kontraktuara; punët shtesë shtohen si pozicion i ri`);
        const q = cum.minus(pos.done);
        if (q.gt(0)) lines.push({ position: pos, quantity: q, cumulative: cum });
      }
      if (!lines.length) throw new BadRequestException('Asnjë punë e re nga situacioni i mëparshëm');

      let accountId = p.revenueAccountId;
      if (!accountId) {
        const [a] = await tx.select({ id: accounts.id }).from(accounts).where(sql`${accounts.code} in ('4200', '4100') and ${accounts.isPostable}`).orderBy(sql`${accounts.code} desc`);
        if (!a) throw new BadRequestException('Zgjidh llogarinë e të hyrave të projektit');
        accountId = a.id;
      }
      const vatActive = vatActiveOn(await loadVatStatus(tx, ctx.businessId), input.date);
      const vatRate = vatActive ? String(Number(p.vatRate)) : '0';
      const [{ next }] = (await tx.execute<{ next: number }>(sql`select coalesce(max(number), 0) + 1 as next from project_situations where project_id = ${id}`)).rows;
      const net = lines.reduce((s, l) => s.plus(l.quantity.times(l.position.unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)), D(0));
      const retention = net.times(p.retentionPercent).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const notes = [`Situacioni nr. ${next} · ${p.code} ${p.name} · punët e kryera deri më ${input.date.split('-').reverse().join('.')}.`,
        retention.gt(0) ? `Garancia ${D(p.retentionPercent).toString()}% (${money(retention)} €) mbahet sipas kontratës dhe paguhet pas pranimit të punëve.` : '']
        .filter(Boolean).join(' ');
      const invoice = await this.invoices.createTx(tx, ctx, InvoiceSchema.parse({
        kind: 'sales', partnerId: p.partnerId, issueDate: input.date, dueDate: input.dueDate, notes,
        lines: lines.map((l) => ({
          description: `${l.position.code} · ${l.position.description}`, accountId, quantity: l.quantity.toString(), unit: l.position.unit,
          unitPrice: D(l.position.unitPrice).toString(), vatRate, projectId: id,
        })),
      }));
      const [s] = await tx.insert(projectSituations).values({
        businessId: ctx.businessId, projectId: id, number: next, date: input.date, invoiceId: invoice.id, net: money(net), retention: money(retention), createdBy: ctx.userId,
      }).returning({ id: projectSituations.id });
      await tx.insert(projectSituationLines).values(lines.map((l) => ({
        situationId: s.id, businessId: ctx.businessId, positionId: l.position.id, cumulative: l.cumulative.toString(), quantity: l.quantity.toString(),
      })));
      await this.ledger.audit(tx, ctx, 'create_situation', 'project', id, { situationId: s.id, number: next, invoiceId: invoice.id, net: money(net) });
      return { situationId: s.id, number: next, invoiceId: invoice.id, net: money(net), retention: money(retention) };
    });
  }

  /** Lista e situacionit për printim: pozicionet me sasinë e mëparshme, të tanishme dhe kumulative. */
  situation(ctx: BusinessContext, id: string, situationId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [s] = await tx.select().from(projectSituations).where(and(eq(projectSituations.id, situationId), eq(projectSituations.projectId, id)));
      if (!s) throw new NotFoundException('Situacioni nuk u gjet');
      const lines = (await tx.execute<{ code: string; description: string; unit: string; contracted: string; unitPrice: string; previous: string; quantity: string; cumulative: string }>(sql`
        select p.code, p.description, p.unit, p.quantity::text as contracted, p.unit_price::text as "unitPrice",
               (l.cumulative - l.quantity)::text as previous, l.quantity::text, l.cumulative::text
          from project_situation_lines l join project_positions p on p.id = l.position_id
         where l.situation_id = ${situationId} order by p.line_no`)).rows;
      return { ...s, lines: lines.map((l) => ({ ...l, amount: money(D(l.quantity).times(l.unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)) })) };
    });
  }

  private async lock(tx: Tx, id: string) {
    const [p] = await tx.select().from(projects).where(eq(projects.id, id)).for('update');
    if (!p) throw new NotFoundException('Projekti nuk u gjet');
    return p;
  }

  private async assertFree(tx: Tx, code: string, exceptId?: string) {
    const [x] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.code, code));
    if (x && x.id !== exceptId) throw new BadRequestException(`Kodi ${code} është i një projekti tjetër`);
  }
}
