import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { desc, eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { authEvents, firmMembers, firms, users } from '../db/schema';
import { Public, SESSION_COOKIE, type AuthedRequest } from './auth.guard';

const PASSWORD = z.string().min(12, 'Fjalëkalimi duhet të ketë të paktën 12 karaktere (kërkesë e ATK-së për SEF)').max(200);
const RegisterSchema = z.object({
  firmName: z.string().trim().min(2).max(200),
  fullName: z.string().trim().min(2).max(200),
  email: z.email().max(320),
  password: PASSWORD,
});
const LoginSchema = z.object({ email: z.email(), password: z.string().min(1) });
const PasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: PASSWORD });

type AuthEventKind = 'register' | 'login' | 'login_failed' | 'logout' | 'password_changed';

const SESSION_HOURS = 12;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly dbs: DbService,
    private readonly jwt: JwtService,
  ) {}

  @Public()
  @Post('register')
  async register(@Body(new ZodPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const email = body.email.toLowerCase();
    const passwordHash = await hash(body.password);
    const userId = randomUUID();
    const firmId = randomUUID();
    await this.dbs.anonymous(async (tx) => {
      const existing = await tx.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, email));
      if (existing.length) throw new ConflictException('Ky email është i regjistruar');
      await tx.insert(users).values({ id: userId, email, passwordHash, fullName: body.fullName });
      await tx.insert(firms).values({ id: firmId, name: body.firmName });
      await tx.insert(firmMembers).values({ firmId, userId, role: 'owner' });
      await this.logEvent(tx, req, 'register', email, userId);
    });
    await this.setSession(res, userId);
    return { userId, firmId };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const email = body.email.toLowerCase();
    const [u] = await this.dbs.db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email));
    // Verifikojmë edhe kur përdoruesi nuk ekziston, që koha e përgjigjes të mos tregojë asgjë.
    const ok = await verify(u?.passwordHash ?? DUMMY_HASH, body.password).catch(() => false);
    if (!u || !ok) {
      await this.dbs.anonymous((tx) => this.logEvent(tx, req, 'login_failed', email, u?.id ?? null));
      throw new UnauthorizedException('Email ose fjalëkalim i gabuar');
    }
    await this.dbs.anonymous((tx) => this.logEvent(tx, req, 'login', email, u.id));
    await this.setSession(res, u.id);
    return { userId: u.id };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.dbs.asUser(req.userId, async (tx) => {
      const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, req.userId));
      if (u) await this.logEvent(tx, req, 'logout', u.email, req.userId);
    });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  /** Ndryshimi i fjalëkalimit kërkon fjalëkalimin aktual dhe regjistrohet si ngjarje sigurie. */
  @Post('password')
  @HttpCode(204)
  async changePassword(@Body(new ZodPipe(PasswordSchema)) body: z.infer<typeof PasswordSchema>, @Req() req: AuthedRequest) {
    if (body.newPassword === body.currentPassword) throw new BadRequestException('Fjalëkalimi i ri duhet të jetë i ndryshëm');
    const [u] = await this.dbs.db.select({ email: users.email, passwordHash: users.passwordHash }).from(users).where(eq(users.id, req.userId));
    if (!u) throw new UnauthorizedException();
    const ok = await verify(u.passwordHash, body.currentPassword).catch(() => false);
    if (!ok) throw new BadRequestException('Fjalëkalimi aktual është i gabuar');
    const passwordHash = await hash(body.newPassword);
    await this.dbs.asUser(req.userId, async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, req.userId));
      await this.logEvent(tx, req, 'password_changed', u.email, req.userId);
    });
  }

  /** Ngjarjet e sigurisë: të vetat, dhe për pronarin/administratorin edhe të anëtarëve të zyrës (RLS). */
  @Get('events')
  events(@Req() req: AuthedRequest) {
    return this.dbs.asUser(req.userId, (tx) =>
      tx
        .select({ id: authEvents.id, kind: authEvents.kind, email: authEvents.email, ip: authEvents.ip, userAgent: authEvents.userAgent, at: authEvents.at })
        .from(authEvents)
        .orderBy(desc(authEvents.at))
        .limit(500),
    );
  }

  private logEvent(tx: Tx, req: Request, kind: AuthEventKind, email: string, userId: string | null) {
    const ua = req.headers['user-agent'];
    return tx.insert(authEvents).values({
      userId, email: email.slice(0, 320), kind, ip: req.ip ?? null, userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null,
    });
  }

  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const [u] = await this.dbs.db
      .select({ id: users.id, email: users.email, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, req.userId));
    if (!u) throw new UnauthorizedException();
    const myFirms = await this.dbs.db
      .select({ id: firms.id, name: firms.name, role: firmMembers.role })
      .from(firmMembers)
      .innerJoin(firms, eq(firms.id, firmMembers.firmId))
      .where(eq(firmMembers.userId, req.userId));
    return { ...u, firms: myFirms };
  }

  private async setSession(res: Response, userId: string) {
    const token = await this.jwt.signAsync({ sub: userId }, { expiresIn: `${SESSION_HOURS}h` });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: SESSION_HOURS * 3600 * 1000,
      path: '/',
    });
  }
}

// Hash i një fjalëkalimi të rastësishëm, vetëm për të barazuar kohën e verifikimit.
const DUMMY_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zl1t3h0xq3cT8hQ0V7pA0m1uBZ7q8Tq9cWm4r8F0x0E';
