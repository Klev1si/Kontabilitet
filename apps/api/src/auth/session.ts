import type { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import { SESSION_COOKIE } from './auth.guard';

export const SESSION_HOURS = 12;

/** Vendos cookie-n e sesionit (httpOnly) për përdoruesin. */
export async function setSession(jwt: JwtService, res: Response, userId: string) {
  const token = await jwt.signAsync({ sub: userId }, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_HOURS * 3600 * 1000,
    path: '/',
  });
}
