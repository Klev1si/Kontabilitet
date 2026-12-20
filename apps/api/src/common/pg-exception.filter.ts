import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

type PgError = { code?: string; message: string; cause?: unknown };

function findPgError(e: unknown): PgError | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur && typeof cur === 'object'; i++) {
    const c = cur as PgError;
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) return c;
    cur = c.cause;
  }
  return undefined;
}

/** Gabimet e bazës (rregullat e librit kryesor, unikat, RLS) kthehen si përgjigje të qarta. */
@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      res.status(exception.getStatus()).json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    const pg = findPgError(exception);
    if (pg?.code === '23514' || pg?.code === 'P0001') {
      res.status(400).json({ message: pg.message });
      return;
    }
    if (pg?.code === '23505') {
      const known: Record<string, string> = {
        invoices_paper_coupon_uq: 'Ky kupon letër është regjistruar tashmë',
        invoices_sales_number_uq: 'Ky numër i faturës së shitjes është regjistruar tashmë.',
      };
      res.status(409).json({ message: known[(pg as { constraint?: string }).constraint ?? ''] ?? 'Ky regjistrim ekziston tashmë' });
      return;
    }
    if (pg?.code === '42501') {
      res.status(403).json({ message: 'Nuk keni qasje' });
      return;
    }
    this.log.error(exception);
    res.status(500).json({ message: 'Gabim i brendshëm' });
  }
}
