import { BadRequestException, Body, Controller, HttpCode, Logger, Post, Put, Req, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash } from '@node-rs/argon2';
import { and, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { users } from '../db/schema';
import { Mailer } from '../reminders/mailer';
import { Public, type AuthedRequest } from './auth.guard';

const Email = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(320)) });
const Reset = z.object({ token: z.string().min(20).max(2048), password: z.string().min(12).max(200) });
const Profile = z.object({ fullName: z.string().trim().min(2).max(200) }).strict();
const Claims = z.object({
  purpose: z.literal('password-reset'), sub: z.uuid(), version: z.number().int().nonnegative(), exp: z.number().int(),
});

@Controller('auth')
export class RecoveryController {
  private readonly log = new Logger('Recovery');
  private readonly limits = new Map<string, { until: number; count: number }>();

  constructor(private readonly dbs: DbService, private readonly jwt: JwtService, private readonly mailer: Mailer) {}

  private allow(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const old = this.limits.get(key);
    if (old && old.until > now) return ++old.count <= max;
    if (this.limits.size >= 10000) {
      for (const [k, v] of this.limits) if (v.until <= now) this.limits.delete(k);
      if (this.limits.size >= 10000) return false;
    }
    this.limits.set(key, { until: now + windowMs, count: 1 });
    return true;
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  async request(@Req() req: Request, @Body(new ZodPipe(Email)) body: z.infer<typeof Email>) {
    const unavailable = new ServiceUnavailableException('Rikuperimi me email nuk është konfiguruar ende.');
    if (!process.env.SMTP_URL || (process.env.SMTP_URL === 'json' && !process.env.VITEST)) throw unavailable;
    let origin: URL;
    try { origin = new URL(process.env.WEB_ORIGIN ?? ''); } catch { throw unavailable; }
    if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname))) {
      throw unavailable;
    }
    const accepted = { accepted: true };
    if (!this.allow('ip:' + req.ip, 15, 900000) || !this.allow('email:' + body.email, 1, 60000)) return accepted;
    const [user] = await this.dbs.db.select({ id: users.id, version: users.sessionVersion, email: users.email })
      .from(users).where(eq(sql`lower(${users.email})`, body.email));
    if (user?.email) void this.deliver({ ...user, email: user.email }, origin.origin).catch(() => this.log.warn('Dërgimi i lidhjes dështoi.'));
    return accepted;
  }

  private async deliver(user: { id: string; version: number; email: string }, origin: string) {
    const token = await this.jwt.signAsync({ sub: user.id, version: user.version, purpose: 'password-reset' },
      { expiresIn: '15m', jwtid: randomUUID() });
    const link = origin + '/reset-password#' + token;
    const note = 'Lidhja vlen 15 minuta. Nëse nuk e kërkove këtë ndryshim, shpërfille këtë email.';
    await this.mailer.send({
      to: user.email, subject: 'Klemora – Rivendos fjalëkalimin',
      text: link + '\n\n' + note, html: '<p><a href="' + link + '">Rivendos fjalëkalimin</a></p><p>' + note + '</p>',
    });
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  async reset(@Body(new ZodPipe(Reset)) body: z.infer<typeof Reset>) {
    const invalid = new BadRequestException('Lidhja ka skaduar ose është përdorur. Kërko një lidhje të re.');
    const claims = Claims.safeParse(await this.jwt.verifyAsync(body.token).catch(() => null));
    if (!claims.success) throw invalid;
    const { sub, version } = claims.data;
    const match = and(sql`${users.email} is not null`, eq(users.id, sub), eq(users.sessionVersion, version));
    const [user] = await this.dbs.db.select({ id: users.id }).from(users).where(match);
    if (!user) throw invalid;
    // Dy kërkesa të njëkohshme nuk mund ta përdorin të njëjtin version.
    const [updated] = await this.dbs.db.update(users).set({
      passwordHash: await hash(body.password), sessionVersion: version + 1,
    }).where(match).returning({ id: users.id });
    if (!updated) throw invalid;
  }

  @Put('profile')
  async profile(@Req() req: AuthedRequest, @Body(new ZodPipe(Profile)) body: z.infer<typeof Profile>) {
    const [user] = await this.dbs.db.update(users).set({ fullName: body.fullName })
      .where(eq(users.id, req.userId)).returning({ fullName: users.fullName });
    return user;
  }
}
