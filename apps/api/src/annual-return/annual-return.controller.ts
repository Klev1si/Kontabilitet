import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AnnualReturnService, DraftSchema, type DraftInput } from './annual-return.service';

const Year = z.looseObject({ year: z.coerce.number().int().min(2000).max(2100) });
const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId/annual-return')
@UseGuards(BusinessGuard)
export class AnnualReturnController {
  constructor(private readonly svc: AnnualReturnService) {}

  @Get(':year')
  @RequirePermission('reports.read')
  get(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(Year)) p: z.infer<typeof Year>) {
    return this.svc.get(ctx, p.year);
  }

  @Put(':year')
  @RequirePermission('journal.post')
  save(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(Year)) p: z.infer<typeof Year>, @Body(new ZodPipe(DraftSchema)) body: DraftInput) {
    return this.svc.saveDraft(ctx, p.year, body);
  }

  @Post(':year/file')
  @HttpCode(200)
  @RequirePermission('journal.post')
  file(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(Year)) p: z.infer<typeof Year>) {
    return this.svc.file(ctx, p.year);
  }

  @Post(':year/cancel')
  @HttpCode(200)
  @RequirePermission('journal.reverse')
  cancel(@Ctx() ctx: BusinessContext, @Param(new ZodPipe(Year)) p: z.infer<typeof Year>, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.svc.cancel(ctx, p.year, body.date);
  }
}
