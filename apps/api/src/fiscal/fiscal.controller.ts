import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { controlReportCsv } from './control-report';
import { DeviceSchema, FiscalService, type DeviceInput } from './fiscal.service';

const ReportQuery = z.object({ from: z.iso.date(), to: z.iso.date() });

/** SEF: pajisja fiskale, kuponët dhe ngjarjet teknike të një biznesi. */
@Controller('businesses/:businessId/fiscal')
@UseGuards(BusinessGuard)
export class FiscalController {
  constructor(private readonly fiscal: FiscalService) {}

  @Get('device')
  @RequirePermission('business.read')
  device(@Ctx() ctx: BusinessContext) {
    return this.fiscal.getDevice(ctx).then((d) => d ?? {});
  }

  @Put('device')
  @RequirePermission('fiscal.manage')
  saveDevice(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(DeviceSchema)) body: DeviceInput) {
    return this.fiscal.saveDevice(ctx, body);
  }

  @Post('device/onboard')
  @HttpCode(200)
  @RequirePermission('fiscal.manage')
  onboard(@Ctx() ctx: BusinessContext) {
    return this.fiscal.onboard(ctx);
  }

  @Get('coupons')
  @RequirePermission('invoices.read')
  coupons(@Ctx() ctx: BusinessContext) {
    return this.fiscal.listCoupons(ctx);
  }

  @Post('coupons/:id/send')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  send(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.resend(ctx, id);
  }

  /** Regjistron printimin; përgjigja tregon nëse ky printim është kopje. */
  @Post('coupons/:id/prints')
  @HttpCode(200)
  @RequirePermission('invoices.read')
  print(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.recordPrint(ctx, id);
  }

  /** Raporti i kontrollit (ditor kur from = to). */
  @Get('reports/control')
  @RequirePermission('reports.read')
  async controlReport(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ReportQuery)) q: z.infer<typeof ReportQuery>) {
    return (await this.fiscal.controlReport(ctx, q.from, q.to)).report;
  }

  @Get('reports/control.csv')
  @RequirePermission('reports.read')
  async controlReportCsv(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ReportQuery)) q: z.infer<typeof ReportQuery>, @Res() res: Response) {
    const { report, businessName } = await this.fiscal.controlReport(ctx, q.from, q.to);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="raporti-kontrollit-${q.from}_${q.to}.csv"`);
    res.send(controlReportCsv(report, businessName));
  }

  @Get('events')
  @RequirePermission('invoices.read')
  events(@Ctx() ctx: BusinessContext) {
    return this.fiscal.listEvents(ctx);
  }
}
