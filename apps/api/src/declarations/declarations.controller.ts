import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CancelSchema, DeclarationsService, FileSchema, type FileInput } from './declarations.service';

const YearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });

/** Deklaratat e dorëzuara në ATK; leja e saktë kontrollohet sipas llojit (TVSH/WR me raportet, pagat me pagat). */
@Controller('businesses/:businessId/declarations')
@UseGuards(BusinessGuard)
export class DeclarationsController {
  constructor(private readonly svc: DeclarationsService) {}

  @Get()
  @RequirePermission('business.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(YearQuery)) q: z.infer<typeof YearQuery>) {
    return this.svc.list(ctx, q.year);
  }

  @Post()
  @RequirePermission('business.read')
  file(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(FileSchema)) body: FileInput) {
    return this.svc.file(ctx, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('business.read')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.svc.cancel(ctx, id, body.reason);
  }
}
