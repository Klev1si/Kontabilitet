import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { OpeningSchema, OpeningService, type OpeningInput } from './opening.service';

@Controller('businesses/:businessId/opening')
@UseGuards(BusinessGuard)
export class OpeningController {
  constructor(private readonly opening: OpeningService) {}

  @Get()
  @RequirePermission('journal.read')
  get(@Ctx() ctx: BusinessContext) {
    return this.opening.get(ctx);
  }

  @Put()
  @RequirePermission('opening.manage')
  save(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(OpeningSchema)) body: OpeningInput) {
    return this.opening.save(ctx, body);
  }

  @Post('post')
  @HttpCode(200)
  @RequirePermission('opening.manage')
  post(@Ctx() ctx: BusinessContext) {
    return this.opening.post(ctx);
  }

  @Post('reopen')
  @HttpCode(200)
  @RequirePermission('opening.manage')
  reopen(@Ctx() ctx: BusinessContext) {
    return this.opening.reopen(ctx);
  }
}
