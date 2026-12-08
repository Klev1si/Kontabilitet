import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import {
  BookSchema, BookUpdateSchema, FiscalBackupService, OutageSchema, OutageUpdateSchema, RegisterSchema, VoidSchema,
} from './fiscal-backup.service';

@Controller('businesses/:businessId/fiscal/backup')
@UseGuards(BusinessGuard)
export class FiscalBackupController {
  constructor(private readonly svc: FiscalBackupService) {}

  @Get()
  @RequirePermission('fiscal.read')
  overview(@Ctx() ctx: BusinessContext) {
    return this.svc.overview(ctx);
  }

  @Post('books')
  @RequirePermission('fiscal.manage')
  createBook(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(BookSchema)) body: z.infer<typeof BookSchema>) {
    return this.svc.createBook(ctx, body);
  }

  @Patch('books/:id')
  @RequirePermission('fiscal.manage')
  updateBook(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(BookUpdateSchema)) body: z.infer<typeof BookUpdateSchema>) {
    return this.svc.updateBook(ctx, id, body);
  }

  @Delete('books/:id')
  @RequirePermission('fiscal.manage')
  deleteBook(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteBook(ctx, id);
  }

  /** Ndërprerjet dhe kuponët e bllokut i shënon mbikëqyrësi i arkave (ose kontabilisti). */
  @Post('outages')
  @RequirePermission('fiscal.backup')
  startOutage(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(OutageSchema)) body: z.infer<typeof OutageSchema>) {
    return this.svc.startOutage(ctx, body);
  }

  @Patch('outages/:id')
  @RequirePermission('fiscal.backup')
  updateOutage(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(OutageUpdateSchema)) body: z.infer<typeof OutageUpdateSchema>) {
    return this.svc.updateOutage(ctx, id, body);
  }

  @Delete('outages/:id')
  @RequirePermission('fiscal.manage')
  deleteOutage(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteOutage(ctx, id);
  }

  @Post('coupons')
  @RequirePermission('fiscal.backup')
  register(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>) {
    return this.svc.register(ctx, body);
  }

  @Post('void')
  @RequirePermission('fiscal.backup')
  voidNumber(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(VoidSchema)) body: z.infer<typeof VoidSchema>) {
    return this.svc.voidNumber(ctx, body);
  }
}
