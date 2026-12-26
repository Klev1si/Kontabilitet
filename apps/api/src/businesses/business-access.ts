import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { PERMISSION_LABELS, PERMISSIONS, type Permission } from '../common/permissions';
import { DbService, type Tx } from '../db/db.service';
import { businessMembers, businesses, firmMembers, roles } from '../db/schema';

const HOSPITALITY_ONLY = 'hospitalityOnly';
export const HospitalityOnly = () => SetMetadata(HOSPITALITY_ONLY, true);
export const REQUIRED_PERMISSION = 'requiredPermission';
/** Kërkon të paktën njërën nga lejet e dhëna. */
export const RequirePermission = (...p: [Permission, ...Permission[]]) => SetMetadata(REQUIRED_PERMISSION, p);

export type BusinessContext = { categoryKey?: string; userId: string; businessId: string; permissions: Permission[]; role: string };
export type BusinessRequest = AuthedRequest & { business: BusinessContext };

export const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<BusinessRequest>().business;
});

/** Lejet e përdoruesit në një biznes. Pronari/administratori i zyrës ka të gjitha lejet. */
export async function resolveAccess(tx: Tx, userId: string, businessId: string) {
  const [b] = await tx.select({ id: businesses.id, firmId: businesses.firmId, categoryKey: businesses.categoryKey }).from(businesses).where(eq(businesses.id, businessId));
  if (!b) return undefined; // RLS e fsheh biznesin nëse përdoruesi nuk ka qasje
  const [fm] = await tx
    .select({ role: firmMembers.role })
    .from(firmMembers)
    .where(and(eq(firmMembers.firmId, b.firmId), eq(firmMembers.userId, userId), inArray(firmMembers.role, ['owner', 'admin'])));
  const scoped = (permissions: Permission[]) => b.categoryKey === 'hospitality'
    ? permissions : permissions.filter(p => p !== 'dining.terminal' && p !== 'dining.prepare');
  if (fm) return { categoryKey: b.categoryKey, role: `firm_${fm.role}`, permissions: scoped([...PERMISSIONS]) };
  const [m] = await tx
    .select({ role: roles.key, permissions: roles.permissions })
    .from(businessMembers)
    .innerJoin(roles, eq(roles.key, businessMembers.roleKey))
    .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.userId, userId)));
  if (!m) return undefined;
  return { categoryKey: b.categoryKey, role: m.role, permissions: scoped(m.permissions as Permission[]) };
}

/** Kontrollon qasjen në `:businessId` dhe lejen e kërkuar nga `@RequirePermission`. */
@Injectable()
export class BusinessGuard implements CanActivate {
  constructor(
    private readonly dbs: DbService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<BusinessRequest>();
    const parsed = z.uuid().safeParse(req.params.businessId);
    if (!parsed.success) throw new NotFoundException('Biznesi nuk u gjet');
    const businessId = parsed.data;
    const access = await this.dbs.asUser(req.userId, (tx) => resolveAccess(tx, req.userId, businessId));
    if (!access) throw new NotFoundException('Biznesi nuk u gjet');
    if (this.reflector.get(HOSPITALITY_ONLY, ctx.getClass()) && access.categoryKey !== 'hospitality') {
      throw new ForbiddenException('Tavolinat përdoren vetëm për restorante dhe bare.');
    }
    const needed = this.reflector.getAllAndOverride<Permission[] | undefined>(REQUIRED_PERMISSION, [ctx.getHandler(), ctx.getClass()]);
    if(access.role==='sales_agent'&&!needed?.includes('crm.agent'))throw new ForbiddenException('Qasja kufizohet te detyrat e shitjeve');
    if(access.role==='branch_manager' && !needed?.includes('branches.local')) throw new ForbiddenException('Qasja kufizohet te dega juaj');
    if (needed && !needed.some((p) => access.permissions.includes(p))) {
      throw new ForbiddenException(`Roli juaj nuk lejon ${PERMISSION_LABELS[needed[0]]}`);
    }
    req.business = { userId: req.userId, businessId, ...access };
    return true;
  }
}
