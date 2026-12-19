import { ForbiddenException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService } from '../db/db.service';

export const AuditQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  userId: z.uuid().optional(),
  entity: z.string().trim().max(60).optional(),
  action: z.string().trim().max(60).optional(),
  entityId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(10).max(500).default(50),
});
export type AuditQueryInput = z.infer<typeof AuditQuery>;

export const LoginsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  userId: z.uuid().optional(),
  failedOnly: z.enum(['0', '1']).optional(),
});

export type AuditRow = {
  id: string; at: string; action: string; entity: string; entityId: string | null; data: unknown;
  userId: string | null; userName: string | null; userEmail: string | null;
};
export type LoginRow = { id: string; at: string; result: string; ip: string | null; userAgent: string | null; email: string; userId: string | null; userName: string | null };

/** Data e Kosovës → kufijtë në UTC për kolonën `at` (timestamptz). */
const dayStart = (d: string) => sql`(${d}::date::timestamp at time zone 'Europe/Belgrade')`;
const dayEnd = (d: string) => sql`((${d}::date + 1)::timestamp at time zone 'Europe/Belgrade')`;

@Injectable()
export class AuditService {
  verify(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [row] = (await tx.execute(sql`select * from audit_verify(${ctx.businessId}::uuid)`)).rows;
      return {
        ok: row.broken_seq == null, checked: Number(row.checked),
        lastSeq: row.last_seq == null ? null : Number(row.last_seq),
        brokenSeq: row.broken_seq == null ? null : Number(row.broken_seq),
        reason: row.reason, verifiedAt: new Date().toISOString(),
      };
    });
  }

  constructor(private readonly dbs: DbService) {}

  /** Gjurmët e veprimeve të biznesit (vetëm lexim; tabela nuk ndryshohet nga aplikacioni). */
  list(ctx: BusinessContext, q: AuditQueryInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const conds = [sql`true`];
      if (q.from) conds.push(sql`a.at >= ${dayStart(q.from)}`);
      if (q.to) conds.push(sql`a.at < ${dayEnd(q.to)}`);
      if (q.userId) conds.push(sql`a.user_id = ${q.userId}`);
      if (q.entity) conds.push(sql`a.entity = ${q.entity}`);
      if (q.action) conds.push(sql`a.action = ${q.action}`);
      if (q.entityId) conds.push(sql`a.entity_id = ${q.entityId}`);
      if (q.q) conds.push(sql`a.data::text ilike ${'%' + q.q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'}`);
      const where = sql.join(conds, sql` and `);
      const total = Number((await tx.execute<{ n: string }>(sql`select count(*)::text as n from audit_log a where ${where}`)).rows[0].n);
      const rows = (await tx.execute<AuditRow>(sql`
        select a.id, to_json(a.at) #>> '{}' as at, a.action, a.entity, a.entity_id as "entityId", a.data,
               a.user_id as "userId", u.full_name as "userName", u.email as "userEmail"
          from audit_log a left join users u on u.id = a.user_id
         where ${where}
         order by a.at desc, a.id desc
         limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`)).rows;
      const facets = (await tx.execute<{ entities: string[]; actions: string[] }>(sql`
        select coalesce(array_agg(distinct entity order by entity), '{}') as entities, coalesce(array_agg(distinct action order by action), '{}') as actions from audit_log`)).rows[0];
      const users = (await tx.execute<{ id: string; name: string; email: string }>(sql`
        select distinct u.id, u.full_name as name, u.email from audit_log a join users u on u.id = a.user_id order by name`)).rows;
      return { total, page: q.page, pageSize: q.pageSize, rows, filters: { ...facets, users } };
    });
  }

  /** Kyçjet e vetë përdoruesit. */
  myLogins(userId: string, limit: number) {
    return this.dbs.asUser(userId, async (tx) => (await tx.execute<LoginRow>(sql`
      select e.id, to_json(e.at) #>> '{}' as at, e.result, e.ip, e.user_agent as "userAgent", e.email, e.user_id as "userId", null::text as "userName"
        from login_events e where e.user_id = ${userId} order by e.at desc limit ${limit}`)).rows);
  }

  /** Kyçjet e anëtarëve të zyrës: vetëm për pronarin ose administratorin (RLS i filtron sipas zyrës). */
  firmLogins(userId: string, firmId: string, q: z.infer<typeof LoginsQuery>) {
    return this.dbs.asUser(userId, async (tx) => {
      const admin = await tx.execute(sql`select 1 from app_admin_firm_ids() f where f = ${firmId}`);
      if (!admin.rows.length) throw new ForbiddenException('Vetëm pronari ose administratori i zyrës sheh kyçjet e anëtarëve');
      return (await tx.execute<LoginRow>(sql`
        select e.id, to_json(e.at) #>> '{}' as at, e.result, e.ip, e.user_agent as "userAgent", e.email, e.user_id as "userId", u.full_name as "userName"
          from login_events e join users u on u.id = e.user_id
         where e.user_id in (select user_id from firm_members where firm_id = ${firmId})
           ${q.userId ? sql`and e.user_id = ${q.userId}` : sql``}
           ${q.failedOnly === '1' ? sql`and e.result in ('bad_password', 'two_factor_failed')` : sql``}
         order by e.at desc limit ${q.limit}`)).rows;
    });
  }
}
