import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CancelSchema, ConfirmationSchema, DECLARATION_KINDS, DeclarationsService, FileSchema, type FileInput } from './declarations.service';

const YearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });

/** Deklaratat e dorëzuara në ATK; leja e saktë kontrollohet sipas llojit (TVSH/WR me raportet, pagat me pagat). */
@Controller('businesses/:businessId/declarations')
@UseGuards(BusinessGuard)
export class DeclarationsController {
  constructor(private readonly svc: DeclarationsService) {}

  @Get('center')
  @RequirePermission('reports.read')
  center(@Ctx() ctx: BusinessContext,
    @Query('year', new ZodPipe(z.coerce.number().int().min(2020).max(2100))) year: number,
    @Query('mode', new ZodPipe(z.enum(['individual', 'company']))) mode: string) {
    return this.svc.center(ctx, year, mode === 'individual');
  }

  @Get('preview')
  @RequirePermission('reports.read')
  preview(@Ctx() ctx: BusinessContext,
    @Query('year', new ZodPipe(z.coerce.number().int().min(2020).max(2100))) year: number,
    @Query('month', new ZodPipe(z.coerce.number().int().min(1).max(12))) month: number,
    @Query('kind', new ZodPipe(z.enum(DECLARATION_KINDS))) kind: (typeof DECLARATION_KINDS)[number]) {
    return this.svc.preview(ctx, kind, year, month);
  }

  @Post('confirmations')
  @RequirePermission('journal.post')
  confirm(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ConfirmationSchema)) body: z.infer<typeof ConfirmationSchema>) {
    if (!ctx.permissions.includes('reports.read')) throw new ForbiddenException();
    return this.svc.confirm(ctx, body);
  }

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
