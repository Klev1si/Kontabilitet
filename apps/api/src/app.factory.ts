import { INestApplication, type LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { AppExceptionFilter } from './common/pg-exception.filter';

export async function createApp(opts: { logger?: LogLevel[] } = {}): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: opts.logger ?? ['error', 'warn', 'log'] });
  // Ekstraktet bankare dërgohen si tekst në JSON; deri në ~5 MB.
  app.useBodyParser('json', { limit: '6mb' });
  app.use(cookieParser());
  app.useGlobalFilters(new AppExceptionFilter());
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  // Pas proxy-ve (Caddy → web → API) adresa e vërtetë e klientit vjen nga X-Forwarded-For; p.sh. TRUST_PROXY=loopback,uniquelocal
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY.split(',').map((s) => s.trim()));
  app.enableShutdownHooks();
  return app;
}
