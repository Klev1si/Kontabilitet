import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DashboardService } from './dashboard.service';

const DateQuery = z.object({ date: z.iso.date().optional() });

@Controller()
export class DashboardController {
  constructor(private readonly dash: DashboardService) {}

  /** Paneli i zyrës: të gjitha bizneset e përdoruesit. */
  @Get('dashboard')
  office(@Req() req: AuthedRequest, @Query(new ZodPipe(DateQuery)) q: z.infer<typeof DateQuery>) {
    return this.dash.office(req.userId, q.date);
  }

  @Get('businesses/:businessId/dashboard')
  @UseGuards(BusinessGuard)
  @RequirePermission('business.read')
  business(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateQuery)) q: z.infer<typeof DateQuery>) {
    return this.dash.business(ctx, q.date);
  }
}
