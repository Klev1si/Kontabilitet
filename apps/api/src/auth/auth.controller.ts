import { Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpCode, Logger, Param, ParseUUIDPipe, Post, Put, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { firmMembers, firms, users } from '../db/schema';
import { AllowDuringSetup, Public, SESSION_COOKIE, type AuthedRequest } from './auth.guard';
import { setSession } from './session';
import { TwoFactorService } from './two-factor.service';

const RegisterSchema = z.object({
  firmName: z.string().trim().min(2).max(200),
  fullName: z.string().trim().min(2).max(200),
  email: z.email().max(320),
  password: z.string().min(10, 'Fjalëkalimi duhet të ketë të paktën 10 karaktere').max(200),
});
const LoginSchema = z.object({ email: z.email(), password: z.string().min(1) });
const CodeSchema = z.object({ code: z.string().trim().min(6, 'Shkruaj kodin').max(20) });
const VerifySchema = CodeSchema.extend({ challenge: z.string().min(10) });
const PasswordSchema = z.object({ password: z.string().min(1, 'Shkruaj fjalëkalimin') });
const DisableSchema = PasswordSchema.extend({ code: z.string().trim().min(6, 'Shkruaj kodin').max(20) });
const RequireSchema = z.object({ requireTwoFactor: z.boolean() });
const ChangePassword = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12, 'Përdor të paktën 12 karaktere').max(200),
}).refine(v => v.currentPassword !== v.newPassword, 'Zgjidh një fjalëkalim të ri');

type LoginResult = 'success' | 'bad_password' | 'unknown_user' | 'two_factor_required' | 'two_factor_failed' | 'two_factor_success';

@Controller('auth')
export class AuthController {
  private readonly log = new Logger('Auth');
  constructor(
    private readonly dbs: DbService,
    private readonly jwt: JwtService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  @Public()
  @Get('registration')
  @Header('Cache-Control', 'no-store')
  registration() {
    return { enabled: (process.env.PUBLIC_REGISTRATION_ENABLED ?? 'true') === 'true' };
  }

  @Public()
  @Post('register')
  async register(@Body(new ZodPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>, @Res({ passthrough: true }) res: Response) {
    if (!this.registration().enabled) throw new ForbiddenException('Regjistrimi publik është mbyllur.');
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
    });
    await this.setSession(res, userId);
    return { userId, firmId };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const [u] = await this.dbs.db
      .select({ id: users.id, passwordHash: users.passwordHash, twoFactor: users.twoFactorEnabledAt, version: users.sessionVersion })
      .from(users)
      .where(eq(sql`lower(${users.email})`, body.email.toLowerCase()));
    // Verifikojmë edhe kur përdoruesi nuk ekziston, që koha e përgjigjes të mos tregojë asgjë.
    const ok = await verify(u?.passwordHash ?? DUMMY_HASH, body.password).catch(() => false);
    if (!u || !ok) {
      await this.record(req, body.email, u ? 'bad_password' : 'unknown_user', u?.id);
      throw new UnauthorizedException('Email ose fjalëkalim i gabuar');
    }
    // Me verifikim me dy hapa: ende pa sesion, vetëm një token i shkurtër për hapin e dytë.
    if (u.twoFactor) {
      await this.record(req, body.email, 'two_factor_required', u.id);
      return { twoFactorRequired: true, challenge: await this.twoFactor.challenge(u.id, u.version) };
    }
    await this.record(req, body.email, 'success', u.id);
    return { userId: u.id, ...(await this.startSession(res, u.id, u.version)) };
  }

  /** Hapi i dytë i kyçjes: kodi nga aplikacioni ose një kod rezervë. */
  @Public()
  @Post('login/verify')
  @HttpCode(200)
  async verifyLogin(@Body(new ZodPipe(VerifySchema)) body: z.infer<typeof VerifySchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { userId, version } = await this.twoFactor.userFromChallenge(body.challenge);
    const [u] = await this.dbs.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    let method: Awaited<ReturnType<TwoFactorService['verifyCode']>>;
    try {
      method = await this.twoFactor.verifyCode(userId, body.code);
    } catch (e) {
      await this.record(req, u?.email ?? '', 'two_factor_failed', userId);
      throw e;
    }
    await this.record(req, u?.email ?? '', 'two_factor_success', userId);
    await setSession(this.jwt, res, userId, false, version);
    const recoveryCodesLeft = method === 'recovery' ? (await this.twoFactor.status(userId)).recoveryCodesLeft : undefined;
    return { userId, method, recoveryCodesLeft };
  }

  @AllowDuringSetup()
  @Get('2fa')
  twoFactorStatus(@Req() req: AuthedRequest) {
    return this.twoFactor.status(req.userId);
  }

  @AllowDuringSetup()
  @Post('2fa/setup')
  @HttpCode(200)
  twoFactorSetup(@Req() req: AuthedRequest, @Body(new ZodPipe(PasswordSchema)) body: z.infer<typeof PasswordSchema>) {
    return this.twoFactor.setup(req.userId, body.password);
  }

  /** Aktivizimi; sesioni i kufizuar (kur zyra e kërkon) bëhet sesion i plotë. */
  @AllowDuringSetup()
  @Post('2fa/enable')
  @HttpCode(200)
  async twoFactorEnable(@Req() req: AuthedRequest, @Body(new ZodPipe(CodeSchema)) body: z.infer<typeof CodeSchema>, @Res({ passthrough: true }) res: Response) {
    const r = await this.twoFactor.enable(req.userId, body.code);
    await setSession(this.jwt, res, req.userId, false, req.sessionVersion);
    return r;
  }

  @Post('2fa/disable')
  @HttpCode(204)
  async twoFactorDisable(@Req() req: AuthedRequest, @Body(new ZodPipe(DisableSchema)) body: z.infer<typeof DisableSchema>) {
    await this.twoFactor.disable(req.userId, body.password, body.code);
  }

  @Post('2fa/recovery-codes')
  @HttpCode(200)
  twoFactorRecoveryCodes(@Req() req: AuthedRequest, @Body(new ZodPipe(CodeSchema)) body: z.infer<typeof CodeSchema>) {
    return this.twoFactor.regenerateRecoveryCodes(req.userId, body.code);
  }

  /** Kërkesa e zyrës që të gjithë anëtarët ta kenë verifikimin me dy hapa (pronari ose administratori). */
  @Get('firms/:firmId/two-factor')
  firmTwoFactor(@Req() req: AuthedRequest, @Param('firmId', ParseUUIDPipe) firmId: string) {
    return this.twoFactor.firmStatus(req.userId, firmId);
  }

  @Put('firms/:firmId/two-factor')
  setFirmTwoFactor(@Req() req: AuthedRequest, @Param('firmId', ParseUUIDPipe) firmId: string, @Body(new ZodPipe(RequireSchema)) body: z.infer<typeof RequireSchema>) {
    return this.twoFactor.setFirmRequirement(req.userId, firmId, body.requireTwoFactor);
  }

  @Post('password')
  @HttpCode(204)
  async changePassword(
    @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(ChangePassword)) input: z.infer<typeof ChangePassword>,
  ) {
    const [account] = await this.dbs.db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, req.userId));
    if (!account?.hash || !(await verify(account.hash, input.currentPassword))) {
      throw new UnauthorizedException('Fjalëkalimi aktual është i gabuar.');
    }
    const [updated] = await this.dbs.db.update(users)
      .set({ passwordHash: await hash(input.newPassword), sessionVersion: req.sessionVersion + 1 })
      .where(and(eq(users.id, req.userId), eq(users.sessionVersion, req.sessionVersion), eq(users.passwordHash, account.hash)))
      .returning({ version: users.sessionVersion });
    if (!updated) throw new ConflictException('Llogaria ka ndryshuar. Kyçu përsëri.');
    await setSession(this.jwt, res, req.userId, false, updated.version);
  }

  @AllowDuringSetup()
  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @AllowDuringSetup()
  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const [u] = await this.dbs.db
      .select({ id: users.id, email: users.email, fullName: users.fullName, twoFactor: sql<boolean>`${users.twoFactorEnabledAt} is not null` })
      .from(users)
      .where(eq(users.id, req.userId));
    if (!u) throw new UnauthorizedException();
    const myFirms = await this.dbs.db
      .select({ id: firms.id, name: firms.name, role: firmMembers.role, requireTwoFactor: firms.requireTwoFactor })
      .from(firmMembers)
      .innerJoin(firms, eq(firms.id, firmMembers.firmId))
      .where(eq(firmMembers.userId, req.userId));
    const { twoFactor, ...rest } = u;
    return { ...rest, twoFactorEnabled: twoFactor, twoFactorSetupRequired: !twoFactor && myFirms.some((f) => f.requireTwoFactor), firms: myFirms };
  }

  /** Historiku i kyçjeve; një gabim këtu nuk e ndalon kyçjen, por regjistrohet. */
  private async record(req: Request, email: string, result: LoginResult, userId?: string) {
    try {
      await this.dbs.db.execute(sql`select app_record_login(${email.toLowerCase()}, ${result}::login_result, ${req.ip ?? null}, ${req.get('user-agent') ?? null}, ${userId ?? null}::uuid)`);
    } catch (e) {
      this.log.error(`Kyçja nuk u regjistrua: ${(e as Error).message}`);
    }
  }

  private setSession(res: Response, userId: string) {
    return setSession(this.jwt, res, userId);
  }

  /** Pa verifikim me dy hapa, por në një zyrë që e kërkon: sesion i kufizuar vetëm për aktivizimin. */
  private async startSession(res: Response, userId: string, version: number) {
    const setup = (await this.twoFactor.requiredBy(userId)).length > 0;
    await setSession(this.jwt, res, userId, setup, version);
    return setup ? { twoFactorSetupRequired: true } : {};
  }
}

// Hash i një fjalëkalimi të rastësishëm, vetëm për të barazuar kohën e verifikimit.
const DUMMY_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zl1t3h0xq3cT8hQ0V7pA0m1uBZ7q8Tq9cWm4r8F0x0E';
