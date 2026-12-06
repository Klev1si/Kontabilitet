import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DeclareSchema, PrepaymentsService, SettingsSchema } from './prepayments.service';

const Year = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
const YearQuarter = Year.extend({ quarter: z.coerce.number().int().min(1).max(4) });
const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId/prepayments')
@UseGuards(BusinessGuard)
export class PrepaymentsController {
  constructor(private readonly svc: PrepaymentsService) {}

  @Get()
  @RequirePermission('reports.read')
  year(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Year)) q: z.infer<typeof Year>) {
    return this.svc.year(ctx, q.year);
  }

  @Put(':year/settings')
  @RequirePermission('journal.post')
  settings(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(Year.passthrough())) p: z.infer<typeof Year>, @Body(new ZodPipe(SettingsSchema)) body: z.infer<typeof SettingsSchema>) {
    return this.svc.saveSettings(ctx, p.year, body);
  }

  @Post(':year/:quarter')
  @RequirePermission('journal.post')
  declare(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(YearQuarter.passthrough())) p: z.infer<typeof YearQuarter>, @Body(new ZodPipe(DeclareSchema)) body: z.infer<typeof DeclareSchema>) {
    return this.svc.declare(ctx, p.year, p.quarter, body);
  }

  @Post('entries/:id/cancel')
  @RequirePermission('journal.reverse')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.svc.cancel(ctx, id, body.date);
  }
}
