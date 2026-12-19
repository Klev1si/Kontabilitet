import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { YearsService } from './years.service';

@Controller('businesses/:businessId/years')
@UseGuards(BusinessGuard)
export class YearsController {
  constructor(private readonly years: YearsService) {}

  @Get()
  @RequirePermission('journal.read')
  list(@Ctx() ctx: BusinessContext) {
    return this.years.list(ctx);
  }

  @Get(':year/closing')
  @RequirePermission('journal.read')
  preview(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.years.preview(ctx, year);
  }

  @Post(':year/close')
  @HttpCode(200)
  @RequirePermission('period.close')
  close(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.years.close(ctx, year);
  }

  @Post(':year/reopen')
  @HttpCode(200)
  @RequirePermission('period.close')
  reopen(@Ctx() ctx: BusinessContext, @Param('year', ParseIntPipe) year: number) {
    return this.years.reopen(ctx, year);
  }
}
