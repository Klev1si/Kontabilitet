import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AnalyticsQuery, AnalyticsService } from './analytics.service';

@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** Krahasimi i bizneseve të zyrës (vetëm ku përdoruesi lexon raportet). */
  @Get('analytics')
  office(@Req() req: AuthedRequest) {
    return this.analytics.office(req.userId);
  }

  @Get('businesses/:businessId/analytics')
  @UseGuards(BusinessGuard)
  @RequirePermission('reports.read')
  business(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AnalyticsQuery)) q: z.infer<typeof AnalyticsQuery>) {
    return this.analytics.business(ctx, q);
  }
}
