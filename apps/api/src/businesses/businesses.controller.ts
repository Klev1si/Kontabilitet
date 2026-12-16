import { Body, Controller, ForbiddenException, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { accounts, auditLog, businessCategories, businessMembers, businesses, firmMembers, roles } from '../db/schema';
import { chartForCategory } from '../ledger/chart-template';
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
  address: z.string().trim().max(300).optional(),
  municipality: z.string().trim().max(100).optional(),
});

const AddMemberSchema = z.object({ userId: z.uuid(), roleKey: z.string().min(1) });

@Controller()
export class BusinessesController {
  constructor(private readonly dbs: DbService) {}

  @Get('categories')
  categories() {
    return this.dbs.db.select().from(businessCategories).orderBy(businessCategories.name);
  }

  @Get('roles')
  roles() {
    return this.dbs.db.select().from(roles);
  }

  /** Bizneset që përdoruesi mund të shohë (RLS bën filtrimin). */
  @Get('businesses')
  list(@Req() req: AuthedRequest) {
    return this.dbs.asUser(req.userId, async (tx) => {
      const rows = await tx.select().from(businesses).orderBy(businesses.name);
      const out = [];
      for (const b of rows) out.push({ ...b, access: await resolveAccess(tx, req.userId, b.id) });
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

      await tx.insert(businesses).values({ id, ...body });
      await tx.execute(sql`select set_config('app.business_id', ${id}, true)`);
      await tx.insert(accounts).values(chartForCategory(body.categoryKey).map((a) => ({ ...a, businessId: id })));
      await tx.insert(auditLog).values({ businessId: id, userId: req.userId, action: 'create', entity: 'business', entityId: id });
      const [b] = await tx.select().from(businesses).where(eq(businesses.id, id));
      return b;
    });
  }

  @Get('businesses/:businessId')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.read')
  get(@Ctx() ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId));
      return { ...b, access: { role: ctx.role, permissions: ctx.permissions } };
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
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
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
