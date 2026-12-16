import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AutoSchema, BankService, IgnoreSchema, ImportSchema, ReconcileSchema, UploadSchema, type ReconcileInput } from './bank.service';

@Controller('businesses/:businessId/bank')
@UseGuards(BusinessGuard)
export class BankController {
  constructor(private readonly bank: BankService) {}

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('payments.create')
  preview(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(UploadSchema)) body: z.infer<typeof UploadSchema>) {
    return this.bank.preview(ctx, body);
  }

  @Get('statements')
  @RequirePermission('payments.read')
  list(@Ctx() ctx: BusinessContext) {
    return this.bank.list(ctx);
  }

  @Post('statements')
  @RequirePermission('payments.create')
  import(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(ImportSchema)) body: z.infer<typeof ImportSchema>) {
    return this.bank.import(ctx, body);
  }

  @Get('statements/:id')
  @RequirePermission('payments.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.bank.get(ctx, id);
  }

  @Delete('statements/:id')
  @HttpCode(204)
  @RequirePermission('payments.create')
  delete(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.bank.delete(ctx, id);
  }

  @Post('statements/:id/auto-reconcile')
  @HttpCode(200)
  @RequirePermission('payments.create')
  auto(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(AutoSchema)) body: z.infer<typeof AutoSchema>) {
    return this.bank.autoReconcile(ctx, id, body);
  }

  @Post('lines/:lineId/reconcile')
  @HttpCode(200)
  @RequirePermission('payments.create')
  reconcile(@Ctx() ctx: BusinessContext, @Param('lineId', ParseUUIDPipe) lineId: string, @Body(new ZodPipe(ReconcileSchema)) body: ReconcileInput) {
    return this.bank.reconcile(ctx, lineId, body);
  }

  @Post('lines/:lineId/ignore')
  @HttpCode(200)
  @RequirePermission('payments.create')
  ignore(@Ctx() ctx: BusinessContext, @Param('lineId', ParseUUIDPipe) lineId: string, @Body(new ZodPipe(IgnoreSchema)) body: z.infer<typeof IgnoreSchema>) {
    return this.bank.ignore(ctx, lineId, body);
  }

  /** Zhbën barazimin ose injorimin (anulon pagesën e krijuar nga rreshti) */
  @Post('lines/:lineId/reopen')
  @HttpCode(200)
  @RequirePermission('payments.cancel')
  reopen(@Ctx() ctx: BusinessContext, @Param('lineId', ParseUUIDPipe) lineId: string) {
    return this.bank.reopen(ctx, lineId);
  }
}
