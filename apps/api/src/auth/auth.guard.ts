import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { and, eq, isNotNull } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { users } from '../db/schema';

export const SESSION_COOKIE = 'kt_session';
export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const ALLOW_SETUP = 'allowTwoFactorSetup';
/** Lejohet edhe me sesion të kufizuar, kur zyra kërkon verifikimin me dy hapa dhe përdoruesi s'e ka aktivizuar ende. */
export const AllowDuringSetup = () => SetMetadata(ALLOW_SETUP, true);

/** `scope: 'setup'`: sesion që lejon vetëm aktivizimin e verifikimit me dy hapa */
export type SessionPayload = { sub: string; scope?: 'setup'; purpose?: string; version?: number };

export type AuthedRequest = Request & { userId: string; sessionVersion: number };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly dbs: DbService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException('Duhet të kyçeni');
    let payload: SessionPayload;
    try {
      payload = await this.jwt.verifyAsync<SessionPayload>(token);
    } catch {
      throw new UnauthorizedException('Sesioni ka skaduar');
    }
    // Tokenët me qëllim tjetër (p.sh. hapi i dytë i kyçjes) nuk janë sesion.
    if (payload.purpose || !payload.sub) throw new UnauthorizedException('Duhet të kyçeni');
    const [account] = await this.dbs.db.select({ version: users.sessionVersion }).from(users).where(and(eq(users.id, payload.sub), isNotNull(users.email)));
    if (!account || account.version !== (payload.version ?? 0)) throw new UnauthorizedException('Sesioni ka skaduar');
    req.sessionVersion = account.version;
    req.userId = payload.sub;
    if (payload.scope === 'setup' && !this.reflector.getAllAndOverride<boolean>(ALLOW_SETUP, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException({ statusCode: 403, code: 'two_factor_setup_required', message: 'Zyra kërkon verifikimin me dy hapa. Aktivizoje te Cilësimet.' });
    }
    return true;
  }
}
