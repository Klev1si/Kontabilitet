import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { PERMISSION_LABELS } from '../common/permissions';
import { DbService } from '../db/db.service';
import { auditLog, businessMembers, businesses, firmMembers, firms, invitations, roles, users } from '../db/schema';
import { Mailer } from '../reminders/mailer';
import { invitationEmail } from '../reminders/templates';

const INVITE_DAYS = 7;

export const InviteSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Email i pavlefshëm').max(320)),
  roleKey: z.string().min(1, 'Zgjidh rolin'),
});
export const RoleSchema = z.object({
  roleKey: z.string().min(1, 'Zgjidh rolin'),
  expectedRoleKey: z.string().min(1).optional(),
});
export const RegisterByInviteSchema = z.object({
  fullName: z.string().trim().min(2, 'Shëno emrin dhe mbiemrin').max(200),
  password: z.string().min(10, 'Fjalëkalimi duhet të ketë të paktën 10 karaktere').max(200),
});

type Lookup = {
  id: string; business_id: string; business_name: string; firm_name: string; email: string; role_key: string; role_name: string;
  invited_by_name: string; expires_at: Date | string; status: 'pending' | 'accepted' | 'revoked' | 'expired'; user_exists: boolean;
};

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function webOrigin() {
  const origin = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
  if (process.env.BREVO_INVITE_API_KEY) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || url.protocol !== 'https:' || url.origin !== origin || url.hostname === 'localhost') {
      throw new ServiceUnavailableException('Vendos adresën publike HTTPS të aplikacionit te WEB_ORIGIN.');
    }
  }
  return origin;
}

@Injectable()
export class MembersService {
  constructor(
    private readonly dbs: DbService,
    private readonly mailer: Mailer,
  ) {}

  /**
   * Lejen members.manage e kontrollon BusinessGuard (pronari/administratori i zyrës dhe kontabilisti kryesor).
   * Askush nën nivelin e zyrës nuk ndryshon ose heq qasjen e vet (e ruan edhe baza).
   */
  private assertNotSelf(ctx: BusinessContext, userId: string) {
    if (userId === ctx.userId && !ctx.role.startsWith('firm_')) {
      throw new ForbiddenException('Nuk mund të ndryshoni ose hiqni qasjen tuaj; këtë e bën pronari ose administratori i zyrës');
    }
  }

  private async assertRole(ctx: BusinessContext, tx: Parameters<Parameters<DbService['asUser']>[1]>[0], roleKey: string) {
    if (['dining_terminal','dining_prep','dining_kitchen','dining_bar'].includes(roleKey) && ctx.categoryKey !== 'hospitality') {
      throw new BadRequestException('Terminali i sallës përdoret vetëm për restorante dhe bare.');
    }
    const [r] = await tx.select({ key: roles.key, name: roles.name }).from(roles).where(eq(roles.key, roleKey));
    if (!r) throw new BadRequestException('Rol i panjohur');
    return r;
  }

  async list(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({ firmId: businesses.firmId }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const profile = {
        userId: users.id, fullName: users.fullName, email: users.email,
        twoFactorEnabled: sql<boolean>`${users.twoFactorEnabledAt} is not null`,
      };
      const firmAdmins = await tx
        .select({ ...profile, role: firmMembers.role })
        .from(firmMembers).innerJoin(users, eq(users.id, firmMembers.userId))
        .where(and(eq(firmMembers.firmId, b.firmId), sql`${firmMembers.role} in ('owner','admin')`))
        .orderBy(asc(users.fullName));
      const members = await tx
        .select({ ...profile, roleKey: roles.key, roleName: roles.name, since: businessMembers.createdAt })
        .from(businessMembers).innerJoin(users, eq(users.id, businessMembers.userId)).innerJoin(roles, eq(roles.key, businessMembers.roleKey))
        .where(and(eq(businessMembers.businessId, ctx.businessId), sql`${users.email} is not null`))
        .orderBy(asc(users.fullName));
      const pending = await tx
        .select({ id: invitations.id, email: invitations.email, roleKey: roles.key, roleName: roles.name, createdAt: invitations.createdAt, expiresAt: invitations.expiresAt, invitedBy: users.fullName })
        .from(invitations).innerJoin(roles, eq(roles.key, invitations.roleKey)).innerJoin(users, eq(users.id, invitations.invitedBy))
        .where(and(eq(invitations.businessId, ctx.businessId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        .orderBy(desc(invitations.createdAt));
      const now = Date.now();
      return {
        firmAdmins,
        members,
        permissionLabels: PERMISSION_LABELS,
        invitations: pending.map((i) => ({ ...i, expired: new Date(i.expiresAt).getTime() <= now })),
        roles: await tx.select({ key: roles.key, name: roles.name, permissions: roles.permissions }).from(roles)
          .where(ctx.categoryKey === 'hospitality' ? undefined : sql`${roles.key} not in ('dining_terminal','dining_prep','dining_kitchen','dining_bar')`),
      };
    });
  }

  /** Krijon ftesën (ose zëvendëson atë të hapur për të njëjtin email) dhe e dërgon me email. */
  async invite(ctx: BusinessContext, input: z.infer<typeof InviteSchema>) {
    const origin = webOrigin();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000);
    const data = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const role = await this.assertRole(ctx, tx, input.roleKey);
      const [b] = await tx.select({ name: businesses.name, firmId: businesses.firmId, firmName: firms.name })
        .from(businesses).innerJoin(firms, eq(firms.id, businesses.firmId)).where(eq(businesses.id, ctx.businessId));
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, input.email));
      if (existing) {
        const [admin] = await tx.select({ role: firmMembers.role }).from(firmMembers)
          .where(and(eq(firmMembers.firmId, b.firmId), eq(firmMembers.userId, existing.id), sql`${firmMembers.role} in ('owner','admin')`));
        if (admin) throw new BadRequestException('Ky përdorues është pronar ose administrator i zyrës dhe ka qasje të plotë');
        const [member] = await tx.select({ role: businessMembers.roleKey }).from(businessMembers)
          .where(and(eq(businessMembers.businessId, ctx.businessId), eq(businessMembers.userId, existing.id)));
        if (member) throw new ConflictException('Ky përdorues ka tashmë qasje në këtë biznes; ndryshoji rolin te lista');
      }
      // Një ftesë e hapur për email: e vjetra anulohet.
      await tx.update(invitations).set({ revokedAt: new Date() })
        .where(and(eq(invitations.businessId, ctx.businessId), eq(sql`lower(${invitations.email})`, input.email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
      const [inv] = await tx.insert(invitations)
        .values({ businessId: ctx.businessId, email: input.email, roleKey: role.key, tokenHash: hashToken(token), invitedBy: ctx.userId, expiresAt })
        .returning({ id: invitations.id });
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'invite', entity: 'invitation', entityId: inv.id, data: { email: input.email, roleKey: role.key } });
      const [me] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, ctx.userId));
      return { id: inv.id, business: b, role, inviter: me.fullName, existingUser: !!existing };
    });
    return this.deliver(data, input.email, token, expiresAt, origin);
  }

  /** Ridërgon ftesën me një lidhje të re; e vjetra nuk vlen më. */
  async resend(ctx: BusinessContext, invitationId: string) {
    const origin = webOrigin();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000);
    const data = await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [inv] = await tx.select().from(invitations)
        .where(and(eq(invitations.id, invitationId), eq(invitations.businessId, ctx.businessId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
      if (!inv) throw new NotFoundException('Ftesa nuk u gjet ose është mbyllur');
      await tx.update(invitations).set({ tokenHash: hashToken(token), expiresAt }).where(eq(invitations.id, inv.id));
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'resend', entity: 'invitation', entityId: inv.id });
      const role = await this.assertRole(ctx, tx, inv.roleKey);
      const [b] = await tx.select({ name: businesses.name, firmId: businesses.firmId, firmName: firms.name })
        .from(businesses).innerJoin(firms, eq(firms.id, businesses.firmId)).where(eq(businesses.id, ctx.businessId));
      const [me] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, ctx.userId));
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, inv.email.toLowerCase()));
      return { id: inv.id, business: b, role, inviter: me.fullName, existingUser: !!existing, email: inv.email };
    });
    return this.deliver(data, data.email, token, expiresAt, origin);
  }

  private async deliver(d: { id: string; business: { name: string; firmName: string }; role: { name: string }; inviter: string; existingUser: boolean }, email: string, token: string, expiresAt: Date, origin: string) {
    const link = `${origin}/invite/${token}`;
    const mail = invitationEmail({ businessName: d.business.name, firmName: d.business.firmName, roleName: d.role.name, invitedBy: d.inviter, link, expiresAt, existingUser: d.existingUser });
    const sent = await this.mailer.sendInvitation({ to: email, ...mail, fromName: d.business.firmName });
    // Lidhja kthehet edhe te administratori, që ta japë vetë kur email-i nuk dërgohet.
    return { id: d.id, email, link, expiresAt, emailStatus: sent.status, emailError: sent.error ?? null };
  }

  async revoke(ctx: BusinessContext, invitationId: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.update(invitations).set({ revokedAt: new Date() })
        .where(and(eq(invitations.id, invitationId), eq(invitations.businessId, ctx.businessId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        .returning({ id: invitations.id });
      if (!r.length) throw new NotFoundException('Ftesa nuk u gjet ose është mbyllur');
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'revoke', entity: 'invitation', entityId: invitationId });
      return { ok: true };
    });
  }

  async setRole(ctx: BusinessContext, userId: string, roleKey: string, expectedRoleKey?: string) {
    this.assertNotSelf(ctx, userId);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const role = await this.assertRole(ctx, tx, roleKey);
      const target = and(eq(businessMembers.businessId, ctx.businessId), eq(businessMembers.userId, userId),
          sql`exists(select 1 from users u where u.id=${businessMembers.userId} and u.email is not null)`);
      const [current] = await tx.select({ roleKey: businessMembers.roleKey }).from(businessMembers)
        .where(target).for('update');
      if (!current) throw new NotFoundException('Përdoruesi nuk është anëtar i këtij biznesi');
      if (expectedRoleKey !== undefined && current.roleKey !== expectedRoleKey) {
        throw new ConflictException('Roli ka ndryshuar ndërkohë. Kontrolloni lejet përsëri.');
      }
      if (current.roleKey === role.key) return { ok: true };
      await tx.update(businessMembers).set({ roleKey: role.key }).where(target);
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'set_member', entity: 'business_member', data: { userId, previousRoleKey: current.roleKey, roleKey: role.key } });
      return { ok: true };
    });
  }

  async remove(ctx: BusinessContext, userId: string) {
    this.assertNotSelf(ctx, userId);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.delete(businessMembers)
        .where(and(eq(businessMembers.businessId, ctx.businessId), eq(businessMembers.userId, userId),
          sql`exists(select 1 from users u where u.id=${businessMembers.userId} and u.email is not null)`))
        .returning({ userId: businessMembers.userId });
      if (!r.length) throw new NotFoundException('Përdoruesi nuk është anëtar i këtij biznesi');
      await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action: 'remove_member', entity: 'business_member', data: { userId } });
      return { ok: true };
    });
  }

  // ---------- Ana e të ftuarit ----------

  private async lookup(token: string, userId?: string): Promise<Lookup | undefined> {
    const run = (tx: Parameters<Parameters<DbService['anonymous']>[0]>[0]) =>
      tx.execute(sql`select * from app_invitation_lookup(${hashToken(token)})`).then((r) => r.rows[0] as Lookup | undefined);
    return userId ? this.dbs.asUser(userId, run) : this.dbs.anonymous(run);
  }

  /** Çfarë sheh i ftuari para se të pranojë. */
  async preview(token: string) {
    const i = await this.lookup(token);
    if (!i) throw new NotFoundException('Ftesa nuk u gjet. Kontrolloni lidhjen ose kërkoni një ftesë të re.');
    return {
      businessName: i.business_name, firmName: i.firm_name, email: i.email, roleKey: i.role_key, roleName: i.role_name,
      invitedBy: i.invited_by_name, expiresAt: i.expires_at, status: i.status, userExists: i.user_exists,
    };
  }

  private assertOpen(i: Lookup | undefined) {
    if (!i) throw new NotFoundException('Ftesa nuk u gjet');
    if (i.status === 'accepted') throw new BadRequestException('Ftesa është pranuar tashmë');
    if (i.status === 'revoked') throw new BadRequestException('Ftesa është anuluar');
    if (i.status === 'expired') throw new BadRequestException('Ftesa ka skaduar; kërkoni një të re');
    return i;
  }

  /** Përdoruesi i kyçur pranon ftesën (duhet të ketë email-in e ftesës). */
  async accept(userId: string, token: string) {
    const i = this.assertOpen(await this.lookup(token, userId));
    return this.dbs.asUser(userId, async (tx) => {
      const [me] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
      if (me?.email?.toLowerCase() !== i.email.toLowerCase()) {
        throw new ForbiddenException(`Kjo ftesë është për ${i.email}. Dilni dhe kyçuni me atë llogari.`);
      }
      const r = await tx.execute(sql`select app_accept_invitation(${hashToken(token)}) as business_id`);
      return { businessId: (r.rows[0] as { business_id: string }).business_id };
    });
  }

  /** I ftuari pa llogari krijon llogarinë (pa zyrë të vetën) dhe pranon ftesën. */
  async register(token: string, input: z.infer<typeof RegisterByInviteSchema>) {
    const i = this.assertOpen(await this.lookup(token));
    if (i.user_exists) throw new ConflictException('Ky email ka tashmë llogari: kyçuni për ta pranuar ftesën');
    const passwordHash = await hash(input.password);
    const [u] = await this.dbs.anonymous((tx) =>
      tx.insert(users).values({ email: i.email.toLowerCase(), passwordHash, fullName: input.fullName }).returning({ id: users.id }),
    );
    const r = await this.accept(u.id, token);
    return { userId: u.id, ...r };
  }
}
