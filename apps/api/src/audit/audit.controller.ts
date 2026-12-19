import { Controller, Get, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AuditQuery, AuditService, LoginsQuery, type AuditQueryInput } from './audit.service';

@Controller('businesses/:businessId/audit-log')
@UseGuards(BusinessGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('verify')
  @RequirePermission('audit.read')
  verify(@Ctx() ctx: BusinessContext) {
    return this.audit.verify(ctx);
  }

  @Get()
  @RequirePermission('audit.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AuditQuery)) q: AuditQueryInput) {
    return this.audit.list(ctx, q);
  }
}

@Controller('auth')
export class LoginsController {
  constructor(private readonly audit: AuditService) {}

  /** Kyçjet e mia (të suksesshme dhe provat e dështuara me email-in tim). */
  @Get('logins')
  mine(@Req() req: AuthedRequest, @Query(new ZodPipe(LoginsQuery)) q: z.infer<typeof LoginsQuery>) {
    return this.audit.myLogins(req.userId, q.limit);
  }

  @Get('firms/:firmId/logins')
  firm(@Req() req: AuthedRequest, @Param('firmId', ParseUUIDPipe) firmId: string, @Query(new ZodPipe(LoginsQuery)) q: z.infer<typeof LoginsQuery>) {
    return this.audit.firmLogins(req.userId, firmId, q);
  }
}
