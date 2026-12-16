import { Body, ConflictException, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { firmMembers, firms, users } from '../db/schema';
import { Public, SESSION_COOKIE, type AuthedRequest } from './auth.guard';

const RegisterSchema = z.object({
  firmName: z.string().trim().min(2).max(200),
  fullName: z.string().trim().min(2).max(200),
  email: z.email().max(320),
  password: z.string().min(12, 'Fjalëkalimi duhet të ketë të paktën 12 karaktere (kërkesë e ATK-së për SEF)').max(200),
});
const LoginSchema = z.object({ email: z.email(), password: z.string().min(1) });

const SESSION_HOURS = 12;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly dbs: DbService,
    private readonly jwt: JwtService,
  ) {}

  @Public()
  @Post('register')
  async register(@Body(new ZodPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>, @Res({ passthrough: true }) res: Response) {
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
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Res({ passthrough: true }) res: Response) {
    const [u] = await this.dbs.db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(sql`lower(${users.email})`, body.email.toLowerCase()));
    // Verifikojmë edhe kur përdoruesi nuk ekziston, që koha e përgjigjes të mos tregojë asgjë.
    const ok = await verify(u?.passwordHash ?? DUMMY_HASH, body.password).catch(() => false);
    if (!u || !ok) throw new UnauthorizedException('Email ose fjalëkalim i gabuar');
    await this.setSession(res, u.id);
    return { userId: u.id };
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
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
