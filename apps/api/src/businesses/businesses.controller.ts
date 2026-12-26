import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { LEGAL_FORMS, type LegalForm } from '../common/vat-status';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { accounts, auditLog, businessCategories, businessMembers, businesses, firmMembers, roles } from '../db/schema';
import { chartForCategory } from '../ledger/chart-template';
import { invoicePreferences, normalizeLogo, PreferencesSchema, type Preferences } from './invoice-preferences';
import { BusinessGuard, Ctx, RequirePermission, resolveAccess, type BusinessContext } from './business-access';

const CreateBusinessSchema = z.object({
  firmId: z.uuid(),
  name: z.string().trim().min(2).max(200),
  categoryKey: z.string().min(1),
  /** NUI (9 shifra) ose numri personal (10 shifra) për personin fizik që fiskalizon */
  nui: z.string().trim().regex(/^\d{9,10}$/, 'NUI duhet të ketë 9 shifra (ose 10 për numrin personal të personit fizik)').optional(),
  fiscalNumber: z.string().trim().max(20).optional(),
  vatNumber: z.string().trim().max(20).optional(),
  vatRegistered: z.boolean().default(false),
  vatRegisteredFrom: z.iso.date().optional(),
  legalForm: z.enum(Object.keys(LEGAL_FORMS) as [LegalForm, ...LegalForm[]]).optional(),
  address: z.string().trim().max(300).optional(),
  municipality: z.string().trim().max(100).optional(),
});

const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const UpdateBusinessSchema = z.object({
  name: z.string().trim().min(2).max(200),
  legalForm: z.enum(Object.keys(LEGAL_FORMS) as [LegalForm, ...LegalForm[]]).nullish().transform((v) => v ?? null),
  nui: z.string().trim().regex(/^\d{9}$/, 'NUI duhet të ketë 9 shifra').nullish().or(z.literal('')).transform((v) => (v ? v : null)),
  fiscalNumber: opt(20),
  vatNumber: opt(20),
  vatRegistered: z.boolean(),
  /** Data e regjistrimit në TVSH; bosh = që nga fillimi i librave */
  vatRegisteredFrom: z.iso.date().nullish().or(z.literal('')).transform((v) => (v ? v : null)),
  address: opt(300),
  municipality: opt(100),
});

const AddMemberSchema = z.object({ userId: z.uuid(), roleKey: z.string().min(1) });

@Controller()
export class BusinessesController {
  constructor(private readonly dbs: DbService) {}

  @Get('businesses/:businessId/invoice-preferences')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.manage')
  getPreferences(@Ctx() ctx: BusinessContext) {
    if (!['firm_owner', 'firm_admin'].includes(ctx.role)) throw new ForbiddenException();
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, tx => invoicePreferences(tx, ctx.businessId));
  }

  @Put('businesses/:businessId/invoice-preferences')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.manage')
  async savePreferences(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(PreferencesSchema)) input: Preferences) {
    if (!['firm_owner', 'firm_admin'].includes(ctx.role)) throw new ForbiddenException();
    const logo = await normalizeLogo(input.logo);
    const mode = input.bank === 'all' || input.bank === 'none' ? input.bank : 'selected';
    const bankId = mode === 'selected' ? input.bank : null;
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      if (bankId) {
        const { rows } = await tx.execute(sql`
          SELECT id FROM bank_accounts WHERE id = ${bankId} AND business_id = ${ctx.businessId}
            AND iban IS NOT NULL AND iban <> ''
        `);
        if (!rows.length) throw new BadRequestException('Zgjidh një llogari bankare të biznesit me IBAN.');
      }
      await tx.execute(sql`
        INSERT INTO invoice_preferences (business_id, logo_png, bank_mode, bank_account_id, layout, accent, closing)
        VALUES (${ctx.businessId}, ${logo}, ${mode}, ${bankId}, ${input.layout}, ${input.accent}, ${input.closing})
        ON CONFLICT (business_id) DO UPDATE SET logo_png = excluded.logo_png,
          bank_mode = excluded.bank_mode, bank_account_id = excluded.bank_account_id,
          layout = excluded.layout, accent = excluded.accent, closing = excluded.closing
      `);
      await tx.insert(auditLog).values({
        businessId: ctx.businessId, userId: ctx.userId, action: 'update', entity: 'invoice_preferences',
        entityId: ctx.businessId, data: { bank: input.bank, hasLogo: !!logo, layout: input.layout, accent: input.accent },
      });
      return { ...input, logo };
    });
  }

  @Get('categories')
  categories() {
    return this.dbs.db.select().from(businessCategories).orderBy(businessCategories.name);
  }

  @Get('legal-forms')
  legalForms() {
    return Object.entries(LEGAL_FORMS).map(([key, label]) => ({ key, label }));
  }

  @Get('roles')
  roles() {
    return this.dbs.db.select().from(roles).where(sql`${roles.key} not in ('dining_terminal','dining_prep','dining_kitchen','dining_bar')`);
  }

  /** Bizneset që përdoruesi mund të shohë (RLS bën filtrimin). */
  @Get('businesses')
  list(@Req() req: AuthedRequest) {
    return this.dbs.asUser(req.userId, async (tx) => {
      const rows = await tx.select().from(businesses).orderBy(businesses.name);
      const out = [];
      for (const b of rows) {
        const access=await resolveAccess(tx,req.userId,b.id);
        out.push(access?.role==='branch_manager'||access?.role==='sales_agent'
          ? {id:b.id,name:b.name,categoryKey:b.categoryKey,access}
          : {...b,access});
      }
      return out;
    });
  }

  @Post('businesses')
  create(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateBusinessSchema)) body: z.infer<typeof CreateBusinessSchema>) {
    const id = randomUUID();
    return this.dbs.asUser(req.userId, async (tx) => {
      const admin = await tx
        .select({ role: firmMembers.role })
        .from(firmMembers)
        .where(sql`${firmMembers.firmId} = ${body.firmId} and ${firmMembers.userId} = ${req.userId} and ${firmMembers.role} in ('owner','admin')`);
      if (!admin.length) throw new ForbiddenException('Vetëm pronari ose administratori i zyrës shton biznese');
      const [cat] = await tx.select().from(businessCategories).where(eq(businessCategories.key, body.categoryKey));
      if (!cat) throw new ForbiddenException('Kategori e panjohur');

      await tx.insert(businesses).values({ id, ...body, vatRegisteredFrom: body.vatRegistered ? body.vatRegisteredFrom : undefined });
      await tx.execute(sql`select set_config('app.business_id', ${id}, true)`);
      await tx.insert(accounts).values(chartForCategory(body.categoryKey).map((a) => ({ ...a, businessId: id })));
      await tx.insert(auditLog).values({ businessId: id, userId: req.userId, action: 'create', entity: 'business', entityId: id });
      const [b] = await tx.select().from(businesses).where(eq(businesses.id, id));
      return b;
    });
  }

  @Get('businesses/:businessId')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.read','branches.local','crm.agent')
  get(@Ctx() ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId));
      if(ctx.role==='branch_manager'||ctx.role==='sales_agent') return {id:b.id,name:b.name,categoryKey:b.categoryKey,access:{role:ctx.role,permissions:ctx.permissions}};
      return { ...b, access: { role: ctx.role, permissions: ctx.permissions } };
    });
  }

  /**
   * Ndryshimi i të dhënave të biznesit. Statusi i TVSH-së vlen për dokumentet e reja: dokumentet e lëshuara e ruajnë
   * trajtimin e tyre. Data e regjistrimit nuk mund të vihet pas shitjeve që janë lëshuar me TVSH.
   */
  @Put('businesses/:businessId')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.manage')
  update(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(UpdateBusinessSchema)) body: z.infer<typeof UpdateBusinessSchema>) {
    const vatRegisteredFrom = body.vatRegistered ? body.vatRegisteredFrom : null;
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [before] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId));
      if (!before) throw new NotFoundException('Biznesi nuk u gjet');

      // Shitjet me TVSH duhet të mbeten brenda periudhës në TVSH.
      const outside = body.vatRegistered ? (vatRegisteredFrom ? sql`< ${vatRegisteredFrom}::date` : null) : null;
      if (outside) {
        const r = await tx.execute<{ n: number; first: string | null }>(sql`
          select count(*)::int as n, min(d)::text as first from (
            select issue_date as d from invoices where kind = 'sales' and status <> 'draft' and vat_total <> 0 and issue_date ${outside}
            union all
            select date from fiscal_coupons where total_tax <> 0 and date ${outside}
          ) x`);
        if (r.rows[0].n > 0) {
          throw new BadRequestException(
            `Ka ${r.rows[0].n} shitje me TVSH para ${vatRegisteredFrom} (e para më ${r.rows[0].first}); data e regjistrimit në TVSH nuk mund të jetë pas tyre`,
          );
        }
      }

      const vatChanged = before.vatRegistered !== body.vatRegistered || before.vatRegisteredFrom !== vatRegisteredFrom;
      const [b] = await tx.update(businesses).set({ ...body, vatRegisteredFrom }).where(eq(businesses.id, ctx.businessId)).returning();
      if (!b) throw new ForbiddenException('Të dhënat e biznesit i ndryshon pronari ose administratori i zyrës');

      // Blerjet e lëshuara në periudhën e re në TVSH që u regjistruan pa zbritje: duhen anuluar dhe regjistruar sërish.
      const warnings: string[] = [];
      if (vatChanged && body.vatRegistered) {
        const r = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from invoices i
           where i.kind = 'purchase' and i.status = 'issued' and i.vat_total <> 0
             and (${vatRegisteredFrom}::date is null or i.issue_date >= ${vatRegisteredFrom}::date)
             and not exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.vat_deductible and l.vat <> 0)`);
        if (r.rows[0].n > 0) {
          warnings.push(`${r.rows[0].n} fatura blerjeje në periudhën me TVSH janë regjistruar pa zbritje të TVSH-së. Nëse TVSH e tyre zbritet, anuloji dhe regjistroji sërish.`);
        }
      }
      if (vatChanged && !body.vatRegistered && before.vatRegistered) {
        warnings.push('Dokumentet e lëshuara ruajnë TVSH-në me të cilën u lëshuan. Faturat e reja të shitjes do të kenë TVSH 0% dhe TVSH e blerjeve do të shkojë në kosto.');
      }
      const changes = Object.fromEntries(Object.entries({ ...body, vatRegisteredFrom })
        .filter(([k, v]) => (before as Record<string, unknown>)[k] !== v)
        .map(([k, v]) => [k, { from: (before as Record<string, unknown>)[k], to: v }]));
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'update', entity: 'business', entityId: ctx.businessId, data: changes });
      return { ...b, access: { role: ctx.role, permissions: ctx.permissions }, warnings };
    });
  }

  @Get('businesses/:businessId/members')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.read')
  members(@Ctx() ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(businessMembers).where(inArray(businessMembers.businessId, [ctx.businessId])),
    );
  }

  @Post('businesses/:businessId/members')
  @UseGuards(BusinessGuard)
  @RequirePermission('members.manage')
  addMember(@Ctx() ctx: BusinessContext, @Param('businessId') _id: string, @Body(new ZodPipe(AddMemberSchema)) body: z.infer<typeof AddMemberSchema>) {
    if (['dining_terminal','dining_prep','dining_kitchen','dining_bar'].includes(body.roleKey) && ctx.categoryKey !== 'hospitality') {
      throw new BadRequestException('Terminali i sallës përdoret vetëm për restorante dhe bare.');
    }
    // Shtimi i drejtpërdrejtë me ID (pa ftesë me email): vetëm pronari/administratori i zyrës.
    if (!ctx.role.startsWith('firm_')) throw new ForbiddenException('Përdoruesit e rinj shtohen me ftesë (Biznesi → Përdoruesit)');
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      if (!(await tx.execute(sql`select 1 from users where id=${body.userId} and email is not null`)).rowCount)
        throw new BadRequestException('Zgjidh një përdorues me llogari personale.');
      await tx
        .insert(businessMembers)
        .values({ businessId: ctx.businessId, userId: body.userId, roleKey: body.roleKey })
        .onConflictDoUpdate({ target: [businessMembers.businessId, businessMembers.userId], set: { roleKey: body.roleKey } });
      await tx.insert(auditLog).values({
        businessId: ctx.businessId, userId: ctx.userId, action: 'set_member', entity: 'business_member', data: body,
      });
      return { ok: true };
    });
  }
}
